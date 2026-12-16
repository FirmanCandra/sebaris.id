<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('payment_settings', 'vapid_public_key')) {
            Schema::table('payment_settings', function (Blueprint $table) {
                $table->string('vapid_public_key', 255)->nullable()->after('doku_is_production');
                $table->text('vapid_private_pem')->nullable()->after('vapid_public_key');
            });
        }

        if (!Schema::hasTable('admin_push_subscriptions')) {
            Schema::create('admin_push_subscriptions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('admin_id')->constrained('admins')->cascadeOnDelete();
                $table->string('endpoint', 500)->unique();
                $table->string('p256dh', 255);
                $table->string('auth', 255);
                $table->string('content_encoding', 32)->default('aes128gcm');
                $table->string('device_label', 150)->nullable();
                $table->string('user_agent', 255)->nullable();
                $table->timestamp('last_notified_at')->nullable();
                $table->timestamps();

                $table->index('admin_id');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('admin_push_subscriptions');

        if (Schema::hasColumn('payment_settings', 'vapid_public_key')) {
            Schema::table('payment_settings', function (Blueprint $table) {
                $table->dropColumn(['vapid_public_key', 'vapid_private_pem']);
            });
        }
    }
};
