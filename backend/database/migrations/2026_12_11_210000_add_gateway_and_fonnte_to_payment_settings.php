<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('payment_settings', function (Blueprint $table) {
            if (!Schema::hasColumn('payment_settings', 'fonnte_enabled')) {
                $table->boolean('fonnte_enabled')->default(false)->after('payment_instructions');
            }
            if (!Schema::hasColumn('payment_settings', 'fonnte_token')) {
                $table->string('fonnte_token', 255)->nullable()->after('fonnte_enabled');
            }
            if (!Schema::hasColumn('payment_settings', 'doku_enabled')) {
                $table->boolean('doku_enabled')->default(false)->after('fonnte_token');
            }
            if (!Schema::hasColumn('payment_settings', 'doku_client_id')) {
                $table->string('doku_client_id', 150)->nullable()->after('doku_enabled');
            }
            if (!Schema::hasColumn('payment_settings', 'doku_secret_key')) {
                $table->string('doku_secret_key', 255)->nullable()->after('doku_client_id');
            }
            if (!Schema::hasColumn('payment_settings', 'doku_is_production')) {
                $table->boolean('doku_is_production')->default(true)->after('doku_secret_key');
            }
        });
    }

    public function down(): void
    {
        Schema::table('payment_settings', function (Blueprint $table) {
            $cols = [
                'fonnte_enabled',
                'fonnte_token',
                'doku_enabled',
                'doku_client_id',
                'doku_secret_key',
                'doku_is_production',
            ];
            foreach ($cols as $col) {
                if (Schema::hasColumn('payment_settings', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
