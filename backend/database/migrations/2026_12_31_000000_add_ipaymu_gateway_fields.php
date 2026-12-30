<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('payment_settings') && !Schema::hasColumn('payment_settings', 'ipaymu_enabled')) {
            Schema::table('payment_settings', function (Blueprint $table) {
                $table->boolean('ipaymu_enabled')->default(false)->after('doku_is_production');
                $table->string('ipaymu_va', 64)->nullable()->after('ipaymu_enabled');
                $table->string('ipaymu_api_key', 255)->nullable()->after('ipaymu_va');
                $table->boolean('ipaymu_is_production')->default(true)->after('ipaymu_api_key');
            });
        }

        if (Schema::hasTable('votes') && !Schema::hasColumn('votes', 'ipaymu_payment_url')) {
            Schema::table('votes', function (Blueprint $table) {
                $table->string('ipaymu_payment_url', 500)->nullable()->after('doku_payment_channel');
                $table->string('ipaymu_session_id', 150)->nullable()->index()->after('ipaymu_payment_url');
                $table->string('ipaymu_transaction_id', 100)->nullable()->index()->after('ipaymu_session_id');
                $table->string('ipaymu_payment_channel', 100)->nullable()->after('ipaymu_transaction_id');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('votes') && Schema::hasColumn('votes', 'ipaymu_payment_url')) {
            Schema::table('votes', function (Blueprint $table) {
                $table->dropColumn([
                    'ipaymu_payment_url',
                    'ipaymu_session_id',
                    'ipaymu_transaction_id',
                    'ipaymu_payment_channel',
                ]);
            });
        }

        if (Schema::hasTable('payment_settings') && Schema::hasColumn('payment_settings', 'ipaymu_enabled')) {
            Schema::table('payment_settings', function (Blueprint $table) {
                $table->dropColumn([
                    'ipaymu_enabled',
                    'ipaymu_va',
                    'ipaymu_api_key',
                    'ipaymu_is_production',
                ]);
            });
        }
    }
};
