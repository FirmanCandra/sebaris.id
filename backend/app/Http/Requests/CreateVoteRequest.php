<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class CreateVoteRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        $rawWa = $this->input('voter_whatsapp');
        if (is_string($rawWa) && trim($rawWa) !== '') {
            // Strip spaces, dashes, dots, parentheses; keep digits and leading +
            $cleaned = preg_replace('/[\s\-.()]+/', '', trim($rawWa));
            if (str_starts_with($cleaned, '+62')) {
                $cleaned = '0' . substr($cleaned, 3);
            } elseif (str_starts_with($cleaned, '628')) {
                $cleaned = '0' . substr($cleaned, 2);
            }
            $this->merge(['voter_whatsapp' => $cleaned]);

            // If voter_contact was omitted on paid form (e.g. guest only entered WA), fill voter_contact with WA
            $contact = $this->input('voter_contact');
            if (!is_string($contact) || trim($contact) === '') {
                $this->merge(['voter_contact' => $cleaned]);
            }
        }
    }

    public function rules(): array
    {
        return [
            'finalist_id' => ['required', 'integer', 'exists:finalists,id'],
            'voter_name' => ['required', 'string', 'max:255'],
            'voter_contact' => ['required', 'string', 'min:4', 'max:255'],
            'voter_whatsapp' => [
                'required_if:type,paid',
                'nullable',
                'string',
                'regex:/^(08|628)[0-9]{7,13}$/',
            ],
            'type' => ['required', 'in:free,paid'],
            'message' => ['nullable', 'string', 'max:500'],
            'is_anonymous' => ['nullable', 'boolean'],
            'vote_amount' => ['nullable', 'integer', 'min:1', 'max:10000'],
            'pricing_mode' => ['nullable', 'string', 'in:package,custom'],
            'package_index' => ['nullable', 'integer', 'min:0', 'max:50'],
            'is_custom_amount' => ['nullable'],
            'payment_method' => ['nullable', 'string', 'in:ipaymu,doku,qris,bank_transfer,free'],
            'bank_account_id' => ['nullable', 'integer', 'exists:bank_accounts,id'],
            'proof_image' => ['nullable', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
            'sender_name' => ['nullable', 'string', 'max:150'],
        ];
    }

    public function messages(): array
    {
        return [
            'finalist_id.required' => 'Pilih kandidat finalis terlebih dahulu.',
            'voter_name.required' => 'Nama lengkap pemilih wajib diisi.',
            'voter_contact.required' => 'Nomor WhatsApp atau Email wajib diisi.',
            'voter_whatsapp.required_if' => 'Nomor WhatsApp aktif wajib diisi untuk konfirmasi persetujuan pembayaran.',
            'voter_whatsapp.regex' => 'Masukkan nomor WhatsApp aktif yang valid (contoh: 081234567890).',
            'type.in' => 'Tipe vote tidak valid.',
            'payment_method.in' => 'Metode pembayaran tidak valid.',
            'proof_image.image' => 'Bukti pembayaran harus berupa file gambar (JPG, PNG, atau WEBP).',
            'proof_image.max' => 'Ukuran file bukti pembayaran maksimal 5 MB.',
        ];
    }
}
