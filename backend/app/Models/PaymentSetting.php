<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class PaymentSetting extends Model
{
    use HasFactory;

    protected $fillable = [
        'qris_enabled',
        'qris_use_dynamic',
        'qris_image',
        'qris_static_payload',
        'qris_merchant_name',
        'qris_nmid',
        'payment_instructions',
    ];

    protected function casts(): array
    {
        return [
            'qris_enabled' => 'boolean',
            'qris_use_dynamic' => 'boolean',
        ];
    }

    public static function current(): self
    {
        return static::query()->first() ?? static::create([
            'qris_enabled' => false,
            'qris_use_dynamic' => true,
        ]);
    }
}
