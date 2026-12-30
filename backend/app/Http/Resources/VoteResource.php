<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class VoteResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $methodLabel = match ($this->payment_method) {
            'ipaymu' => 'iPaymu Payment Gateway',
            'doku' => 'DOKU Payment Gateway',
            'qris' => 'QRIS Dinamis',
            'bank_transfer' => 'Transfer Bank',
            'free' => 'Gratis',
            default => $this->payment_method ? strtoupper($this->payment_method) : ($this->type === 'free' ? 'Gratis' : 'Transfer Bank'),
        };

        $host = $request ? $request->getSchemeAndHttpHost() : rtrim((string) config('app.url'), '/');
        $receiptUrl = $this->reference_id
            ? rtrim($host, '/') . '/bukti/' . $this->reference_id
            : null;

        return [
            'id' => $this->id,
            'reference_id' => $this->reference_id,
            'receipt_url' => $receiptUrl,
            'finalist_id' => $this->finalist_id,
            'voter_name' => $this->voter_name,
            'voter_contact' => $this->voter_contact,
            'voter_whatsapp' => $this->voter_whatsapp,
            'vote_amount' => $this->vote_amount,
            'total_price' => $this->total_price ?? 0,
            'type' => $this->type,
            'payment_method' => $this->payment_method ?? ($this->type === 'free' ? 'free' : 'bank_transfer'),
            'payment_method_label' => $methodLabel,
            'bank_account_id' => $this->bank_account_id,
            'payment_destination_label' => $this->payment_destination_label,
            'qris_dynamic_payload' => $this->qris_dynamic_payload,
            'doku_payment_url' => $this->doku_payment_url,
            'doku_payment_channel' => $this->doku_payment_channel,
            'ipaymu_payment_url' => $this->ipaymu_payment_url,
            'ipaymu_payment_channel' => $this->ipaymu_payment_channel,
            'sender_name' => $this->sender_name,
            'has_payment_proof' => (bool) $this->payment_proof,
            'payment_proof_uploaded_at' => $this->payment_proof_uploaded_at?->toISOString(),
            'status' => $this->status,
            'rejection_reason' => $this->rejection_reason,
            'paid_at' => $this->paid_at?->toISOString(),
            'approved_at' => $this->approved_at?->toISOString(),
            'rejected_at' => $this->rejected_at?->toISOString(),
            'expires_at' => $this->expires_at?->toISOString(),
            'finalist' => $this->relationLoaded('finalist') && $this->finalist ? [
                'id' => $this->finalist->id,
                'name' => $this->finalist->name,
                'photo' => $this->finalist->photo,
                'category_id' => $this->finalist->category_id,
                'category_name' => $this->finalist->category?->name,
                'category_slug' => $this->finalist->category?->slug,
            ] : null,
            'created_at' => $this->created_at?->toISOString(),
        ];
    }
}
