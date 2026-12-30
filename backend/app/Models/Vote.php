<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Vote extends Model
{
    use HasFactory;

    protected $fillable = [
        'reference_id',
        'user_id',
        'finalist_id',
        'voter_name',
        'voter_contact',
        'voter_whatsapp',
        'message',
        'is_anonymous',
        'vote_amount',
        'total_price',
        'type',
        'payment_method',
        'bank_account_id',
        'payment_destination_label',
        'qris_dynamic_payload',
        'doku_payment_url',
        'doku_invoice_number',
        'doku_payment_channel',
        'ipaymu_payment_url',
        'ipaymu_session_id',
        'ipaymu_transaction_id',
        'ipaymu_payment_channel',
        'gateway_payload',
        'payment_proof',
        'payment_proof_uploaded_at',
        'sender_name',
        'status',
        'rejection_reason',
        'paid_at',
        'approved_by',
        'approved_at',
        'rejected_at',
        'expires_at',
    ];

    protected function casts(): array
    {
        return [
            'vote_amount' => 'integer',
            'total_price' => 'integer',
            'is_anonymous' => 'boolean',
            'gateway_payload' => 'array',
            'paid_at' => 'datetime',
            'payment_proof_uploaded_at' => 'datetime',
            'approved_at' => 'datetime',
            'rejected_at' => 'datetime',
            'expires_at' => 'datetime',
        ];
    }

    public function finalist(): BelongsTo
    {
        return $this->belongsTo(Finalist::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function bankAccount(): BelongsTo
    {
        return $this->belongsTo(BankAccount::class);
    }

    public function approvedByAdmin(): BelongsTo
    {
        return $this->belongsTo(Admin::class, 'approved_by');
    }
}
