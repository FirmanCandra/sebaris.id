<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const DEFAULT_CLIENT_QRIS = '00020101021126610014COM.GO-JEK.WWW01189360091439462143960210G9462143960303UMI51440014ID.CO.QRIS.WWW0215ID10253754108890303UMI5204729653033605802ID5920Ridwan Habach, CNDSR6013KOTA SEMARANG61055025662070703A0163045893';

    public function up(): void
    {
        Schema::table('payment_settings', function (Blueprint $table) {
            if (!Schema::hasColumn('payment_settings', 'qris_use_dynamic')) {
                $table->boolean('qris_use_dynamic')->default(true)->after('qris_enabled');
            }
            if (!Schema::hasColumn('payment_settings', 'qris_static_payload')) {
                $table->text('qris_static_payload')->nullable()->after('qris_image');
            }
        });

        Schema::table('votes', function (Blueprint $table) {
            if (!Schema::hasColumn('votes', 'voter_whatsapp')) {
                $table->string('voter_whatsapp', 50)->nullable()->after('voter_contact');
            }
            if (!Schema::hasColumn('votes', 'qris_dynamic_payload')) {
                $table->text('qris_dynamic_payload')->nullable()->after('payment_destination_label');
            }
        });

        // Pre-configure client's GoPay Merchant Static->Dynamic QRIS if no QRIS is configured yet
        $existing = DB::table('payment_settings')->first();
        if (!$existing) {
            DB::table('payment_settings')->insert([
                'qris_enabled' => true,
                'qris_use_dynamic' => true,
                'qris_static_payload' => self::DEFAULT_CLIENT_QRIS,
                'qris_merchant_name' => 'RIDWAN HABACH, CNDSR',
                'qris_nmid' => 'ID1025375410889',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        } elseif (empty($existing->qris_static_payload) && empty($existing->qris_image)) {
            DB::table('payment_settings')
                ->where('id', $existing->id)
                ->update([
                    'qris_enabled' => true,
                    'qris_use_dynamic' => true,
                    'qris_static_payload' => self::DEFAULT_CLIENT_QRIS,
                    'qris_merchant_name' => $existing->qris_merchant_name ?: 'RIDWAN HABACH, CNDSR',
                    'qris_nmid' => $existing->qris_nmid ?: 'ID1025375410889',
                    'updated_at' => now(),
                ]);
        }
    }

    public function down(): void
    {
        Schema::table('votes', function (Blueprint $table) {
            $cols = array_filter(
                ['voter_whatsapp', 'qris_dynamic_payload'],
                fn ($c) => Schema::hasColumn('votes', $c)
            );
            if (!empty($cols)) {
                $table->dropColumn($cols);
            }
        });

        Schema::table('payment_settings', function (Blueprint $table) {
            $cols = array_filter(
                ['qris_use_dynamic', 'qris_static_payload'],
                fn ($c) => Schema::hasColumn('payment_settings', $c)
            );
            if (!empty($cols)) {
                $table->dropColumn($cols);
            }
        });
    }
};
