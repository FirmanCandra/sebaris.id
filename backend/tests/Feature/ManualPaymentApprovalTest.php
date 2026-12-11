<?php

namespace Tests\Feature;

use App\Models\Admin;
use App\Models\BankAccount;
use App\Models\Category;
use App\Models\Event;
use App\Models\Finalist;
use App\Models\PaymentSetting;
use App\Models\Vote;
use App\Services\QrisDynamicService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class ManualPaymentApprovalTest extends TestCase
{
    use RefreshDatabase;

    private const CLIENT_GOPAY_STATIC_QRIS = '00020101021126610014COM.GO-JEK.WWW01189360091439462143960210G9462143960303UMI51440014ID.CO.QRIS.WWW0215ID10253754108890303UMI5204729653033605802ID5920Ridwan Habach, CNDSR6013KOTA SEMARANG61055025662070703A0163045893';

    private function createCategoryAndFinalist(): array
    {
        $event = Event::create([
            'name' => 'Pemilihan Duta Kampus 2026',
            'start_date' => now()->subDay()->toDateString(),
            'end_date' => now()->addDays(5)->toDateString(),
            'status' => 'active',
        ]);

        $category = Category::create([
            'event_id' => $event->id,
            'name' => 'Duta Putra',
            'status' => 'active',
            'price_per_vote' => 5000,
            'allow_free_vote' => true,
            'vote_packages' => [
                ['amount' => 10, 'price' => 45000, 'label' => '10 Suara Hemat', 'popular' => true],
            ],
        ]);

        $finalist = Finalist::create([
            'category_id' => $category->id,
            'name' => 'Bima Pratama',
            'vote_count' => 0,
        ]);

        return [$event, $category, $finalist];
    }

    private function createAdmin(): Admin
    {
        return Admin::create([
            'name' => 'Super Admin',
            'email' => 'admin@sebaris.test',
            'password' => bcrypt('secret123'),
            'role' => 'superadmin',
            'is_active' => true,
        ]);
    }

    public function test_qris_dynamic_service_converts_static_gopay_merchant_qris_with_valid_crc16(): void
    {
        $this->assertTrue(QrisDynamicService::validate(self::CLIENT_GOPAY_STATIC_QRIS));

        $meta = QrisDynamicService::extractMetadata(self::CLIENT_GOPAY_STATIC_QRIS);
        $this->assertSame('Ridwan Habach, CNDSR', $meta['merchant_name']);
        $this->assertSame('KOTA SEMARANG', $meta['merchant_city']);
        $this->assertSame('ID1025375410889', $meta['nmid']);

        $dynamic50k = QrisDynamicService::generateDynamic(self::CLIENT_GOPAY_STATIC_QRIS, 50000);
        $this->assertTrue(QrisDynamicService::validate($dynamic50k));
        $this->assertStringStartsWith('000201010212', $dynamic50k);
        $this->assertStringContainsString('540550000', $dynamic50k);
        $this->assertNotSame(self::CLIENT_GOPAY_STATIC_QRIS, $dynamic50k);
    }

    public function test_existing_production_qris_image_row_auto_upgrades_to_dynamic_qris_with_locked_amount(): void
    {
        [$event, $category, $finalist] = $this->createCategoryAndFinalist();

        // Simulate production DB state where admin previously uploaded Ridwan Habach poster before dynamic QRIS existed
        $setting = PaymentSetting::query()->first();
        $setting->update([
            'qris_enabled' => true,
            'qris_image' => 'payment_qris/ridwan_poster.jpg',
            'qris_merchant_name' => 'RIDWAN HABACH',
            'qris_nmid' => 'ID1025375410889',
            'qris_static_payload' => null,
        ]);

        $res = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Budi Santoso',
            'voter_contact' => 'budi@example.com',
            'voter_whatsapp' => '081234567890',
            'type' => 'paid',
            'vote_amount' => 10,
            'payment_method' => 'qris',
        ])
            ->assertCreated()
            ->assertJsonPath('payment.qris.is_dynamic', true);

        $dynamicPayload = $res->json('payment.qris.dynamic_payload');
        $this->assertNotEmpty($dynamicPayload);
        $this->assertStringStartsWith('000201010212', $dynamicPayload);
        $this->assertStringContainsString('540545000', $dynamicPayload);
        $this->assertTrue(QrisDynamicService::validate($dynamicPayload));
    }

    public function test_admin_can_manage_bank_accounts_and_configure_dynamic_qris(): void
    {
        Storage::fake('public');
        $admin = $this->createAdmin();

        $this->actingAs($admin, 'sanctum')
            ->postJson('/api/admin/bank-accounts', [
                'bank_name' => 'BCA',
                'account_number' => '1234567890',
                'account_name' => 'PT Sebaris Karya',
                'is_active' => true,
            ])
            ->assertCreated()
            ->assertJsonPath('data.bank_name', 'BCA');

        $qrisFile = UploadedFile::fake()->image('qris.png', 500, 500);

        $this->actingAs($admin, 'sanctum')
            ->post('/api/admin/payment-settings/qris', [
                'qris_image' => $qrisFile,
                'qris_static_payload' => self::CLIENT_GOPAY_STATIC_QRIS,
                'qris_use_dynamic' => '1',
                'qris_merchant_name' => 'RIDWAN HABACH, CNDSR',
                'qris_enabled' => '1',
            ])
            ->assertOk()
            ->assertJsonPath('qris.enabled', true)
            ->assertJsonPath('qris.use_dynamic', true)
            ->assertJsonPath('qris.is_payload_valid', true)
            ->assertJsonPath('qris.merchant_name', 'RIDWAN HABACH, CNDSR')
            ->assertJsonPath('qris.nmid', 'ID1025375410889');

        $setting = PaymentSetting::current();
        $this->assertNotNull($setting->qris_image);
        Storage::disk('public')->assertExists($setting->qris_image);

        $this->getJson('/api/payment-methods')
            ->assertOk()
            ->assertJsonPath('has_payment_methods', true)
            ->assertJsonPath('qris.enabled', true)
            ->assertJsonPath('qris.is_dynamic', true)
            ->assertJsonCount(1, 'banks');
    }

    public function test_paid_vote_requires_active_whatsapp_and_generates_locked_dynamic_qris_and_receipt_status(): void
    {
        [$event, $category, $finalist] = $this->createCategoryAndFinalist();

        // Missing voter_whatsapp on paid vote must return 422
        $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Siti Aminah',
            'voter_contact' => 'siti@example.com',
            'type' => 'paid',
            'vote_amount' => 10,
            'payment_method' => 'qris',
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['voter_whatsapp']);

        // Paid vote with +62 WhatsApp format normalizes to 08... and generates locked Rp 45.000 dynamic QRIS
        $res = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Siti Aminah',
            'voter_contact' => 'siti@example.com',
            'voter_whatsapp' => '+62 812-3456-7890',
            'type' => 'paid',
            'vote_amount' => 10,
            'payment_method' => 'qris',
        ])
            ->assertCreated()
            ->assertJsonPath('data.voter_whatsapp', '081234567890')
            ->assertJsonPath('data.total_price', 45000)
            ->assertJsonPath('payment.qris.is_dynamic', true);

        $referenceId = $res->json('data.reference_id');
        $dynamicPayload = $res->json('payment.qris.dynamic_payload');
        $this->assertNotEmpty($dynamicPayload);
        $this->assertTrue(QrisDynamicService::validate($dynamicPayload));
        $this->assertStringContainsString('540545000', $dynamicPayload);

        // Receipt status endpoint (/api/votes/{ref}/status) returns dynamic QRIS & receipt URL
        $this->getJson("/api/votes/{$referenceId}/status")
            ->assertOk()
            ->assertJsonPath('data.reference_id', $referenceId)
            ->assertJsonPath('data.voter_whatsapp', '081234567890')
            ->assertJsonPath('payment_methods.qris.dynamic_payload', $dynamicPayload);

        // Check vote search matches both 0812... and 62812...
        $this->getJson('/api/votes/check?query=6281234567890')
            ->assertOk()
            ->assertJsonPath('data.0.reference_id', $referenceId);
    }

    public function test_paid_vote_via_bank_transfer_requires_proof_and_manual_admin_approval(): void
    {
        Storage::fake('public');
        [$event, $category, $finalist] = $this->createCategoryAndFinalist();
        $admin = $this->createAdmin();

        $bank = BankAccount::create([
            'bank_name' => 'Mandiri',
            'account_number' => '137000998877',
            'account_name' => 'Panitia Sebaris',
            'is_active' => true,
        ]);

        // 1. User creates paid order using configured package (10 votes -> Rp 45.000)
        $orderRes = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Rani Wijaya',
            'voter_contact' => 'rani@example.com',
            'voter_whatsapp' => '081298765432',
            'type' => 'paid',
            'vote_amount' => 10,
            'payment_method' => 'bank_transfer',
            'bank_account_id' => $bank->id,
        ])
            ->assertCreated()
            ->assertJsonPath('data.status', 'pending')
            ->assertJsonPath('data.total_price', 45000)
            ->assertJsonPath('data.voter_whatsapp', '081298765432')
            ->assertJsonPath('payment.bank.bank_name', 'Mandiri');

        $referenceId = $orderRes->json('data.reference_id');

        // Finalist vote count must STILL be 0 before approval!
        $this->assertDatabaseHas('finalists', ['id' => $finalist->id, 'vote_count' => 0]);

        // 2. User uploads proof of payment
        $proofFile = UploadedFile::fake()->image('bukti_tf.jpg', 800, 1000);
        $this->post('/api/votes/' . $referenceId . '/upload-proof', [
            'proof_image' => $proofFile,
            'sender_name' => 'Rani W',
        ])
            ->assertOk()
            ->assertJsonPath('data.status', 'waiting_approval')
            ->assertJsonPath('is_waiting_approval', true);

        // Finalist vote count still 0 while waiting approval
        $this->assertDatabaseHas('finalists', ['id' => $finalist->id, 'vote_count' => 0]);

        $vote = Vote::where('reference_id', $referenceId)->firstOrFail();
        Storage::disk('public')->assertExists($vote->payment_proof);

        // 3. Admin approves manually
        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.status', 'confirmed')
            ->assertJsonPath('data.voter_whatsapp', '081298765432');

        // Vote count must now be incremented by 10!
        $this->assertDatabaseHas('finalists', ['id' => $finalist->id, 'vote_count' => 10]);

        // 4. Double approval must be blocked cleanly without adding extra votes
        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/approve")
            ->assertUnprocessable();

        $this->assertDatabaseHas('finalists', ['id' => $finalist->id, 'vote_count' => 10]);
    }

    public function test_paid_vote_via_qris_can_be_rejected_and_reuploaded_then_approved(): void
    {
        Storage::fake('public');
        [$event, $category, $finalist] = $this->createCategoryAndFinalist();
        $admin = $this->createAdmin();

        $setting = PaymentSetting::current();
        $setting->update([
            'qris_enabled' => true,
            'qris_use_dynamic' => true,
            'qris_static_payload' => self::CLIENT_GOPAY_STATIC_QRIS,
            'qris_merchant_name' => 'RIDWAN HABACH, CNDSR',
        ]);

        $orderRes = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Doni Saputra',
            'voter_contact' => '081234567899',
            'voter_whatsapp' => '081234567899',
            'type' => 'paid',
            'vote_amount' => 5,
            'payment_method' => 'qris',
        ])
            ->assertCreated()
            ->assertJsonPath('data.payment_method', 'qris')
            ->assertJsonPath('data.total_price', 25000);

        $referenceId = $orderRes->json('data.reference_id');
        $vote = Vote::where('reference_id', $referenceId)->firstOrFail();

        // First upload (blurry proof)
        $this->post('/api/votes/' . $referenceId . '/upload-proof', [
            'proof_image' => UploadedFile::fake()->image('blur.jpg', 400, 400),
            'sender_name' => 'Doni',
        ])->assertOk();

        // Admin rejects with reason
        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/reject", [
                'rejection_reason' => 'Foto bukti buram, nominal tidak terbaca.',
            ])
            ->assertOk()
            ->assertJsonPath('data.status', 'rejected')
            ->assertJsonPath('data.rejection_reason', 'Foto bukti buram, nominal tidak terbaca.');

        $this->assertDatabaseHas('finalists', ['id' => $finalist->id, 'vote_count' => 0]);

        // User re-uploads clearer proof
        $this->post('/api/votes/' . $referenceId . '/upload-proof', [
            'proof_image' => UploadedFile::fake()->image('clear.jpg', 800, 800),
            'sender_name' => 'Doni Saputra',
        ])
            ->assertOk()
            ->assertJsonPath('data.status', 'waiting_approval')
            ->assertJsonPath('data.rejection_reason', null);

        // Admin approves
        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.status', 'confirmed');

        $this->assertDatabaseHas('finalists', ['id' => $finalist->id, 'vote_count' => 5]);
    }

    public function test_admin_can_update_category_vote_packages_without_resending_name(): void
    {
        [$event, $category] = $this->createCategoryAndFinalist();
        $admin = $this->createAdmin();

        $packages = [
            ['amount' => 2, 'price' => 20000, 'label' => '2 Suara', 'popular' => false],
            ['amount' => 5, 'price' => 50000, 'label' => '5 Suara', 'popular' => true],
        ];

        $this->actingAs($admin, 'sanctum')
            ->putJson("/api/admin/categories/{$category->id}", [
                'vote_packages' => $packages,
            ])
            ->assertOk()
            ->assertJsonPath('data.vote_packages.0.amount', 2)
            ->assertJsonPath('data.vote_packages.1.price', 50000);
    }
}
