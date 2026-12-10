<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('bank_accounts')) {
            Schema::create('bank_accounts', function (Blueprint $table) {
                $table->id();
                $table->string('bank_name', 100);
                $table->string('account_number', 100);
                $table->string('account_name', 150);
                $table->boolean('is_active')->default(true);
                $table->unsignedInteger('sort_order')->default(1);
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('payment_settings')) {
            Schema::create('payment_settings', function (Blueprint $table) {
                $table->id();
                $table->boolean('qris_enabled')->default(false);
                $table->string('qris_image')->nullable();
                $table->string('qris_merchant_name', 150)->nullable();
                $table->string('qris_nmid', 100)->nullable();
                $table->text('payment_instructions')->nullable();
                $table->timestamps();
            });
        }

        Schema::table('votes', function (Blueprint $table) {
            if (!Schema::hasColumn('votes', 'bank_account_id')) {
                $table->foreignId('bank_account_id')
                    ->nullable()
                    ->after('payment_method')
                    ->constrained('bank_accounts')
                    ->nullOnDelete();
            }
            if (!Schema::hasColumn('votes', 'payment_destination_label')) {
                $table->string('payment_destination_label', 255)->nullable()->after('bank_account_id');
            }
            if (!Schema::hasColumn('votes', 'payment_proof')) {
                $table->string('payment_proof')->nullable()->after('payment_destination_label');
            }
            if (!Schema::hasColumn('votes', 'payment_proof_uploaded_at')) {
                $table->timestamp('payment_proof_uploaded_at')->nullable()->after('payment_proof');
            }
            if (!Schema::hasColumn('votes', 'sender_name')) {
                $table->string('sender_name', 150)->nullable()->after('payment_proof_uploaded_at');
            }
            if (!Schema::hasColumn('votes', 'rejection_reason')) {
                $table->text('rejection_reason')->nullable()->after('status');
            }
            if (!Schema::hasColumn('votes', 'approved_by')) {
                $table->unsignedBigInteger('approved_by')->nullable()->after('paid_at');
            }
            if (!Schema::hasColumn('votes', 'approved_at')) {
                $table->timestamp('approved_at')->nullable()->after('approved_by');
            }
            if (!Schema::hasColumn('votes', 'rejected_at')) {
                $table->timestamp('rejected_at')->nullable()->after('approved_at');
            }
            if (!Schema::hasColumn('votes', 'expires_at')) {
                $table->timestamp('expires_at')->nullable()->after('rejected_at');
            }
        });
    }

    public function down(): void
    {
        Schema::table('votes', function (Blueprint $table) {
            if (Schema::hasColumn('votes', 'bank_account_id')) {
                $table->dropConstrainedForeignId('bank_account_id');
            }
            $cols = array_filter([
                'payment_destination_label',
                'payment_proof',
                'payment_proof_uploaded_at',
                'sender_name',
                'rejection_reason',
                'approved_by',
                'approved_at',
                'rejected_at',
                'expires_at',
            ], fn ($col) => Schema::hasColumn('votes', $col));

            if (!empty($cols)) {
                $table->dropColumn($cols);
            }
        });

        Schema::dropIfExists('payment_settings');
        Schema::dropIfExists('bank_accounts');
    }
};
