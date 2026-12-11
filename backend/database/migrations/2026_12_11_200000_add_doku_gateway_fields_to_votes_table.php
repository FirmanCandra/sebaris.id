<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('votes', function (Blueprint $table) {
            if (!Schema::hasColumn('votes', 'doku_payment_url')) {
                $table->text('doku_payment_url')->nullable()->after('qris_dynamic_payload');
            }
            if (!Schema::hasColumn('votes', 'doku_invoice_number')) {
                $table->string('doku_invoice_number', 100)->nullable()->index()->after('doku_payment_url');
            }
            if (!Schema::hasColumn('votes', 'doku_payment_channel')) {
                $table->string('doku_payment_channel', 100)->nullable()->after('doku_invoice_number');
            }
            if (!Schema::hasColumn('votes', 'gateway_payload')) {
                $table->json('gateway_payload')->nullable()->after('doku_payment_channel');
            }
        });
    }

    public function down(): void
    {
        Schema::table('votes', function (Blueprint $table) {
            $columns = ['doku_payment_url', 'doku_invoice_number', 'doku_payment_channel', 'gateway_payload'];
            foreach ($columns as $col) {
                if (Schema::hasColumn('votes', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
