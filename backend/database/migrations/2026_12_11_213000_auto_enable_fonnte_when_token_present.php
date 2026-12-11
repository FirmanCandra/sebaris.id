<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (
            Schema::hasTable('payment_settings') &&
            Schema::hasColumn('payment_settings', 'fonnte_token') &&
            Schema::hasColumn('payment_settings', 'fonnte_enabled')
        ) {
            DB::table('payment_settings')
                ->whereNotNull('fonnte_token')
                ->where('fonnte_token', '!=', '')
                ->update(['fonnte_enabled' => true]);
        }
    }

    public function down(): void
    {
        // No-op
    }
};
