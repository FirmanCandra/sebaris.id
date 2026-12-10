<?php

namespace Tests\Feature;

use App\Models\Admin;
use App\Models\BankAccount;
use App\Models\Category;
use App\Models\Event;
use App\Models\Finalist;
use App\Models\PaymentSetting;
use App\Models\Vote;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class ManualPaymentApprovalTest extends TestCase
{
    use RefreshDatabase;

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

    public function test_admin_can_manage_bank_accounts_and_upload_qris(): void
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
                'qris_merchant_name' => 'SEBARIS OFFICIAL',
                'qris_enabled' => '1',
            ])
            ->assertOk()
            ->assertJsonPath('qris.enabled', true)
            ->assertJsonPath('qris.merchant_name', 'SEBARIS OFFICIAL');

        $setting = PaymentSetting::current();
        $this->assertNotNull($setting->qris_image);
        Storage::disk('public')->assertExists($setting->qris_image);

        $this->getJson('/api/payment-methods')
            ->assertOk()
            ->assertJsonPath('has_payment_methods', true)
            ->assertJsonPath('qris.enabled', true)
            ->assertJsonCount(1, 'banks');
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
            'type' => 'paid',
            'vote_amount' => 10,
            'payment_method' => 'bank_transfer',
            'bank_account_id' => $bank->id,
        ])
            ->assertCreated()
            ->assertJsonPath('data.status', 'pending')
            ->assertJsonPath('data.total_price', 45000)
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
            ->assertJsonPath('data.status', 'confirmed');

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

        PaymentSetting::create([
            'qris_enabled' => true,
            'qris_image' => 'payment_qris/official.png',
            'qris_merchant_name' => 'SEBARIS QRIS',
        ]);

        $orderRes = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Doni Saputra',
            'voter_contact' => '081234567899',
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
