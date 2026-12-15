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
}
