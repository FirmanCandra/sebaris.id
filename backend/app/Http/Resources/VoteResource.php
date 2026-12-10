<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class VoteResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $methodLabel = match ($this->payment_method) {
            'qris' => 'QRIS',
            'bank_transfer' => 'Transfer Bank',
            'free' => 'Gratis',
            default => $this->payment_method ? strtoupper($this->payment_method) : ($this->type === 'free' ? 'Gratis' : 'Transfer Bank'),
        };

        return [
            'id' => $this->id,
            'reference_id' => $this->reference_id,
            'finalist_id' => $this->finalist_id,
            'voter_name' => $this->voter_name,
            'voter_contact' => $this->voter_contact,
            'vote_amount' => $this->vote_amount,
            'total_price' => $this->total_price ?? 0,
            'type' => $this->type,
            'payment_method' => $this->payment_method ?? ($this->type === 'free' ? 'free' : 'bank_transfer'),
            'payment_method_label' => $methodLabel,
            'bank_account_id' => $this->bank_account_id,
            'payment_destination_label' => $this->payment_destination_label,
            'sender_name' => $this->sender_name,
            'has_payment_proof' => (bool) $this->payment_proof,
            'payment_proof_uploaded_at' => $this->payment_proof_uploaded_at?->toISOString(),
            'status' => $this->status,
            'rejection_reason' => $this->rejection_reason,
            'paid_at' => $this->paid_at?->toISOString(),
            'approved_at' => $this->approved_at?->toISOString(),
            'rejected_at' => $this->rejected_at?->toISOString(),
            'expires_at' => $this->expires_at?->toISOString(),
            'finalist' => $this->relationLoaded('finalist') ? [
                'id' => $this->finalist->id,
                'name' => $this->finalist->name,
                'photo' => $this->finalist->photo,
                'category_name' => $this->finalist->category?->name,
            ] : null,
            'created_at' => $this->created_at?->toISOString(),
        ];
    }
}
