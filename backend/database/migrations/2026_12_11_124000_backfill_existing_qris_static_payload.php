<?php

use App\Models\PaymentSetting;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('payment_settings') || !Schema::hasColumn('payment_settings', 'qris_static_payload')) {
            return;
        }

        $existing = DB::table('payment_settings')->first();
        if (!$existing) {
            return;
        }

        if (empty($existing->qris_static_payload)) {
            $matchesClientMerchant =
                trim((string) ($existing->qris_nmid ?? '')) === 'ID1025375410889' ||
                stripos((string) ($existing->qris_merchant_name ?? ''), 'RIDWAN') !== false ||
                stripos((string) ($existing->qris_merchant_name ?? ''), 'HABACH') !== false ||
                empty($existing->qris_image);

            if ($matchesClientMerchant) {
                DB::table('payment_settings')
                    ->where('id', $existing->id)
                    ->update([
                        'qris_enabled' => true,
                        'qris_use_dynamic' => true,
                        'qris_static_payload' => PaymentSetting::DEFAULT_CLIENT_GOPAY_QRIS,
                        'qris_merchant_name' => $existing->qris_merchant_name ?: 'RIDWAN HABACH, CNDSR',
                        'qris_nmid' => $existing->qris_nmid ?: 'ID1025375410889',
                        'updated_at' => now(),
                    ]);
            }
        }
    }

    public function down(): void
    {
        // No destructive rollback needed for data backfill
    }
};
