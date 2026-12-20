<?php

namespace Tests\Feature;

use App\Models\Admin;
use App\Models\Category;
use App\Models\Event;
use App\Models\Finalist;
use App\Models\Vote;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AdminPaymentAdjustTest extends TestCase
{
    use RefreshDatabase;

    private function seedPaidVote(string $status = 'waiting_approval', int $voteAmount = 10, int $totalPrice = 5000): array
    {
        $event = Event::create([
            'name' => 'Test Event',
            'start_date' => now()->subDay()->toDateString(),
            'end_date' => now()->addDays(5)->toDateString(),
            'status' => 'active',
        ]);

        $category = Category::create([
            'event_id' => $event->id,
            'name' => 'Kategori Test',
            'status' => 'active',
            'price_per_vote' => 500,
            'allow_free_vote' => false,
        ]);

        $finalist = Finalist::create([
            'category_id' => $category->id,
            'name' => 'Finalis 01',
            'vote_count' => $status === 'confirmed' ? $voteAmount : 0,
        ]);

        $vote = Vote::create([
            'reference_id' => 'SVT-20261215-TEST01',
            'finalist_id' => $finalist->id,
            'voter_name' => 'Budi',
            'voter_contact' => '081234567890',
            'voter_whatsapp' => '081234567890',
            'vote_amount' => $voteAmount,
            'total_price' => $totalPrice,
            'type' => 'paid',
            'payment_method' => 'bank_transfer',
            'status' => $status,
            'paid_at' => $status === 'confirmed' ? now() : null,
        ]);

        $admin = Admin::create([
            'name' => 'Admin Test',
            'email' => 'admin@sebaris.test',
            'password' => bcrypt('secret123'),
            'role' => 'superadmin',
            'is_active' => true,
        ]);

        return [$admin, $finalist, $vote];
    }

    public function test_admin_can_adjust_waiting_payment_before_approval(): void
    {
        [$admin, $finalist, $vote] = $this->seedPaidVote('waiting_approval', 10, 5000);

        $this->actingAs($admin, 'sanctum')
            ->getJson('/api/admin/payments?status=waiting_approval')
            ->assertOk()
            ->assertJsonPath('data.0.category.price_per_vote', 500);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/adjust", [
                'total_price' => 100000,
                'vote_amount' => 200,
            ])
            ->assertOk()
            ->assertJsonPath('data.total_price', 100000)
            ->assertJsonPath('data.vote_amount', 200);

        $this->assertEquals(0, $finalist->fresh()->vote_count);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.status', 'confirmed');

        $this->assertEquals(200, $finalist->fresh()->vote_count);
    }

    public function test_admin_can_adjust_confirmed_payment_and_sync_finalist_vote_delta(): void
    {
        [$admin, $finalist, $vote] = $this->seedPaidVote('confirmed', 10, 5000);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/adjust", [
                'total_price' => 100000,
                'vote_amount' => 200,
            ])
            ->assertOk()
            ->assertJsonPath('data.total_price', 100000)
            ->assertJsonPath('data.vote_amount', 200);

        $this->assertEquals(200, $finalist->fresh()->vote_count);
        $this->assertEquals(100000, $vote->fresh()->total_price);
        $this->assertEquals(200, $vote->fresh()->vote_amount);
    }

    public function test_new_vote_order_is_blocked_after_deadline_but_admin_can_still_approve_and_adjust(): void
    {
        [$admin, $finalist, $vote] = $this->seedPaidVote('waiting_approval', 20, 10000);

        $category = $finalist->category;
        $event = $category->event;

        // Close voting window (10 minutes ago in WIB)
        $pastWib = now('Asia/Jakarta')->subMinutes(10);
        $event->update([
            'end_date' => $pastWib->toDateString(),
            'end_time' => $pastWib->format('H:i'),
        ]);
        $category->update([
            'end_date' => $pastWib->toDateString(),
            'end_time' => $pastWib->format('H:i'),
        ]);

        // 1. New vote order MUST be rejected (422) after deadline
        $this->postJson('/api/votes', [
            'finalist_id' => $finalist->id,
            'voter_name' => 'Late Voter',
            'voter_contact' => '081234567899',
            'voter_whatsapp' => '081234567899',
            'type' => 'paid',
            'vote_amount' => 10,
            'pricing_mode' => 'package',
            'is_custom_amount' => 0,
            'payment_method' => 'qris',
        ])->assertStatus(422);

        // 2. Admin CAN still approve existing waiting_approval order after deadline
        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.status', 'confirmed');

        $this->assertEquals(20, $finalist->fresh()->vote_count);

        // 3. Even if category/event is set to inactive, admin can still adjust/approve
        $category->update(['status' => 'inactive']);
        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/admin/payments/{$vote->id}/adjust", [
                'total_price' => 25000,
                'vote_amount' => 50,
            ])
            ->assertOk()
            ->assertJsonPath('data.vote_amount', 50);

        $this->assertEquals(50, $finalist->fresh()->vote_count);
    }
}
