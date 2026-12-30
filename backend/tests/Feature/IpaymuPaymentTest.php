<?php

namespace Tests\Feature;

use App\Models\Admin;
use App\Models\Category;
use App\Models\Event;
use App\Models\Finalist;
use App\Models\PaymentSetting;
use App\Services\IpaymuCheckoutService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class IpaymuPaymentTest extends TestCase
{
    use RefreshDatabase;

    private function seedEnvironment(): array
    {
        $event = Event::create([
            'name' => 'Event iPaymu Test',
            'start_date' => now()->subDay()->toDateString(),
            'end_date' => now()->addDays(5)->toDateString(),
            'status' => 'active',
        ]);

        $category = Category::create([
            'event_id' => $event->id,
            'name' => 'Kategori Utama',
            'slug' => 'kategori-utama',
            'status' => 'active',
            'price_per_vote' => 500,
            'allow_free_vote' => false,
            'vote_packages' => [
                ['amount' => 20, 'price' => 10000, 'label' => '20 Suara', 'popular' => true],
            ],
        ]);

        $finalist = Finalist::create([
            'category_id' => $category->id,
            'name' => 'Finalis Satu',
            'vote_count' => 0,
        ]);

        $setting = PaymentSetting::current();
        $setting->update([
            'ipaymu_enabled' => true,
            'ipaymu_va' => '1179000000999999',
            'ipaymu_api_key' => 'TEST-IPAYMU-KEY-123456',
            'ipaymu_is_production' => true,
        ]);

        return [$category, $finalist, $setting];
    }

    public function test_ipaymu_checkout_creates_session_and_webhook_confirms_vote_idempotently(): void
    {
        [, $finalist] = $this->seedEnvironment();

        $capturedRef = null;

        Http::fake(function ($request) use (&$capturedRef) {
            $url = $request->url();
            if (str_ends_with($url, '/api/v2/payment')) {
                $body = json_decode($request->body(), true);
                $capturedRef = $body['referenceId'] ?? null;

                // Verify HMAC signature header matches formula
                $expectedSig = IpaymuCheckoutService::generateSignature(
                    'POST',
                    '1179000000999999',
                    'TEST-IPAYMU-KEY-123456',
                    $request->body()
                );
                $this->assertSame($expectedSig, $request->header('signature')[0] ?? null);

                return Http::response([
                    'Status' => 200,
                    'Message' => 'success',
                    'Data' => [
                        'SessionID' => 'SID-TEST-9988',
                        'Url' => 'https://my.ipaymu.com/payment/SID-TEST-9988',
                    ],
                ], 200);
            }

            if (str_ends_with($url, '/api/v2/transaction')) {
                return Http::response([
                    'Status' => 200,
                    'Message' => 'success',
                    'Data' => [
                        'TransactionId' => 778899,
                        'ReferenceId' => $capturedRef,
                        'Via' => 'qris',
                        'Channel' => 'qris',
                        'Total' => '10000.00',
                        'SubTotal' => '10000.00',
                        'Status' => 1,
                        'StatusDesc' => 'Berhasil',
                    ],
                ], 200);
            }

            return Http::response(['Status' => 200], 200);
        });

        $createRes = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Andi Pratama',
            'voter_contact' => 'andi@example.com',
            'voter_whatsapp' => '081234567890',
            'type' => 'paid',
            'vote_amount' => 20,
            'pricing_mode' => 'package',
            'package_index' => 0,
            'is_custom_amount' => 0,
            'payment_method' => 'ipaymu',
        ])
            ->assertCreated()
            ->assertJsonPath('payment.payment_method', 'ipaymu')
            ->assertJsonPath('payment.payment_url', 'https://my.ipaymu.com/payment/SID-TEST-9988');

        $referenceId = $createRes->json('data.reference_id');
        $this->assertEquals(0, $finalist->fresh()->vote_count);

        // First webhook notification confirms the vote
        $this->post('/api/payments/ipaymu/notification', [
            'trx_id' => '778899',
            'sid' => 'SID-TEST-9988',
            'reference_id' => $referenceId,
            'status' => 'berhasil',
            'status_code' => 1,
        ])->assertOk();

        $this->assertEquals(20, $finalist->fresh()->vote_count);

        // Duplicate webhook retry MUST NOT double-count votes
        $this->post('/api/payments/ipaymu/notification', [
            'trx_id' => '778899',
            'sid' => 'SID-TEST-9988',
            'reference_id' => $referenceId,
            'status' => 'berhasil',
            'status_code' => 1,
        ])->assertOk();

        $this->assertEquals(20, $finalist->fresh()->vote_count);
    }

    public function test_return_url_status_check_with_trx_id_confirms_vote_even_before_webhook(): void
    {
        [, $finalist] = $this->seedEnvironment();
        $capturedRef = null;

        Http::fake(function ($request) use (&$capturedRef) {
            if (str_ends_with($request->url(), '/api/v2/payment')) {
                $body = json_decode($request->body(), true);
                $capturedRef = $body['referenceId'] ?? null;

                return Http::response([
                    'Status' => 200,
                    'Data' => [
                        'SessionID' => 'SID-FAST-111',
                        'Url' => 'https://my.ipaymu.com/payment/SID-FAST-111',
                    ],
                ], 200);
            }

            if (str_ends_with($request->url(), '/api/v2/transaction')) {
                return Http::response([
                    'Status' => 200,
                    'Data' => [
                        'TransactionId' => 554433,
                        'ReferenceId' => $capturedRef,
                        'Via' => 'va',
                        'Channel' => 'bca',
                        'Total' => '15000.00',
                        'SubTotal' => '15000.00',
                        'Status' => 1,
                        'StatusDesc' => 'Berhasil',
                    ],
                ], 200);
            }

            return Http::response(['Status' => 200], 200);
        });

        $createRes = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Siti Aminah',
            'voter_contact' => '081299998888',
            'voter_whatsapp' => '081299998888',
            'type' => 'paid',
            'vote_amount' => 30,
            'pricing_mode' => 'custom',
            'is_custom_amount' => 1,
            'payment_method' => 'ipaymu',
        ])->assertCreated();

        $ref = $createRes->json('data.reference_id');

        $this->getJson("/api/votes/{$ref}/status?trx_id=554433&sid=SID-FAST-111")
            ->assertOk()
            ->assertJsonPath('is_confirmed', true)
            ->assertJsonPath('data.status', 'confirmed');

        $this->assertEquals(30, $finalist->fresh()->vote_count);
    }

    public function test_admin_can_save_and_test_ipaymu_settings(): void
    {
        $this->seedEnvironment();
        $admin = Admin::create([
            'name' => 'Super Admin',
            'email' => 'admin@sebaris.test',
            'password' => bcrypt('secret123'),
            'role' => 'superadmin',
            'is_active' => true,
        ]);

        Http::fake([
            '*/api/v2/payment-method-list' => Http::response([
                'Status' => 200,
                'Data' => [
                    ['Code' => 'qris', 'Name' => 'QRIS'],
                    ['Code' => 'va', 'Name' => 'Virtual Account'],
                ],
            ], 200),
            '*/api/v2/history' => Http::response([
                'Status' => 406,
                'Message' => 'invalid IP',
            ], 406),
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson('/api/admin/payment-settings/integrations', [
                'ipaymu_enabled' => false,
                'ipaymu_va' => '11790011223344',
                'ipaymu_api_key' => 'NEW-KEY-99887766',
                'ipaymu_is_production' => true,
            ])
            ->assertOk()
            ->assertJsonPath('integrations.ipaymu_va', '11790011223344')
            ->assertJsonPath('integrations.has_ipaymu_api_key', true);

        $this->actingAs($admin, 'sanctum')
            ->postJson('/api/admin/payment-settings/test-ipaymu')
            ->assertOk()
            ->assertJsonPath('credentials_valid', true)
            ->assertJsonPath('ip_whitelisted', false);
    }

    public function test_ipaymu_rejects_below_1000_rupiah_and_check_votes_auto_syncs(): void
    {
        [, $finalist] = $this->seedEnvironment();

        // 1. 1 suara x Rp 500 = Rp 500 (< Rp 1.000 minimum) must return 422 cleanly
        $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Rina',
            'voter_contact' => '081233334444',
            'voter_whatsapp' => '081233334444',
            'type' => 'paid',
            'vote_amount' => 1,
            'pricing_mode' => 'custom',
            'is_custom_amount' => 1,
            'payment_method' => 'ipaymu',
        ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['vote_amount']);

        // 2. 2 suara x Rp 500 = Rp 1.000 succeeds and auto-syncs via /api/votes/check
        $capturedRef = null;
        Http::fake(function ($request) use (&$capturedRef) {
            if (str_ends_with($request->url(), '/api/v2/payment')) {
                $body = json_decode($request->body(), true);
                $capturedRef = $body['referenceId'] ?? null;
                return Http::response([
                    'Status' => 200,
                    'Data' => [
                        'SessionID' => 'SID-MIN-1000',
                        'Url' => 'https://payment.ipaymu.com/#/SID-MIN-1000',
                    ],
                ], 200);
            }
            if (str_ends_with($request->url(), '/api/v2/history')) {
                return Http::response([
                    'Status' => 200,
                    'Data' => [
                        'Transaction' => [
                            [
                                'TransactionId' => 991122,
                                'ReferenceId' => $capturedRef,
                                'Status' => 1,
                                'StatusDesc' => 'Berhasil',
                                'Via' => 'qris',
                                'Channel' => 'qris',
                                'Total' => '1000.00',
                            ],
                        ],
                    ],
                ], 200);
            }
            if (str_ends_with($request->url(), '/api/v2/transaction')) {
                return Http::response([
                    'Status' => 200,
                    'Data' => [
                        'TransactionId' => 991122,
                        'ReferenceId' => $capturedRef,
                        'Status' => 1,
                        'StatusDesc' => 'Berhasil',
                        'Via' => 'qris',
                        'Channel' => 'qris',
                        'Total' => '1000.00',
                        'SubTotal' => '1000.00',
                    ],
                ], 200);
            }
            return Http::response(['Status' => 200], 200);
        });

        $res = $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Rina',
            'voter_contact' => '081233334444',
            'voter_whatsapp' => '081233334444',
            'type' => 'paid',
            'vote_amount' => 2,
            'pricing_mode' => 'custom',
            'is_custom_amount' => 1,
            'payment_method' => 'ipaymu',
        ])->assertCreated();

        $ref = $res->json('data.reference_id');

        $this->getJson("/api/votes/check?query={$ref}")
            ->assertOk()
            ->assertJsonPath('data.0.status', 'confirmed');

        $this->assertEquals(2, $finalist->fresh()->vote_count);
    }
}
