<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('events', function (Blueprint $table) {
            if (!Schema::hasColumn('events', 'start_time')) {
                $table->string('start_time', 5)->nullable()->default('00:00')->after('start_date');
            }
            if (!Schema::hasColumn('events', 'end_time')) {
                $table->string('end_time', 5)->nullable()->default('23:59')->after('end_date');
            }
        });

        Schema::table('categories', function (Blueprint $table) {
            if (!Schema::hasColumn('categories', 'start_time')) {
                $table->string('start_time', 5)->nullable()->default('00:00')->after('start_date');
            }
            if (!Schema::hasColumn('categories', 'end_time')) {
                $table->string('end_time', 5)->nullable()->default('23:59')->after('end_date');
            }
        });
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            foreach (['start_time', 'end_time'] as $col) {
                if (Schema::hasColumn('events', $col)) {
                    $table->dropColumn($col);
                }
            }
        });

        Schema::table('categories', function (Blueprint $table) {
            foreach (['start_time', 'end_time'] as $col) {
                if (Schema::hasColumn('categories', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
