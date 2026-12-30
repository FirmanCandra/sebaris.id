<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Schema;

class PaymentSetting extends Model
{
    use HasFactory;

    public const DEFAULT_CLIENT_GOPAY_QRIS = '00020101021126610014COM.GO-JEK.WWW01189360091439462143960210G9462143960303UMI51440014ID.CO.QRIS.WWW0215ID10253754108890303UMI5204729653033605802ID5920Ridwan Habach, CNDSR6013KOTA SEMARANG61055025662070703A0163045893';

    protected $fillable = [
        'qris_enabled',
        'qris_use_dynamic',
        'qris_image',
        'qris_static_payload',
        'qris_merchant_name',
        'qris_nmid',
        'payment_instructions',
        'fonnte_enabled',
        'fonnte_token',
        'doku_enabled',
        'doku_client_id',
        'doku_secret_key',
        'doku_is_production',
        'ipaymu_enabled',
        'ipaymu_va',
        'ipaymu_api_key',
        'ipaymu_is_production',
        'vapid_public_key',
        'vapid_private_pem',
    ];

    protected function casts(): array
    {
        return [
            'qris_enabled' => 'boolean',
            'qris_use_dynamic' => 'boolean',
            'fonnte_enabled' => 'boolean',
            'doku_enabled' => 'boolean',
            'doku_is_production' => 'boolean',
            'ipaymu_enabled' => 'boolean',
            'ipaymu_is_production' => 'boolean',
        ];
    }

    public static function current(): self
    {
        $setting = static::query()->first();

        if (!$setting) {
            $hasDynamicCols = Schema::hasColumn('payment_settings', 'qris_static_payload');
            return static::create(array_merge([
                'qris_enabled' => true,
                'qris_merchant_name' => 'RIDWAN HABACH, CNDSR',
                'qris_nmid' => 'ID1025375410889',
            ], $hasDynamicCols ? [
                'qris_use_dynamic' => true,
                'qris_static_payload' => self::DEFAULT_CLIENT_GOPAY_QRIS,
            ] : []));
        }

        // Auto-backfill static EMVCo payload if production row already had Ridwan Habach's poster image uploaded earlier
        if (
            empty($setting->qris_static_payload) &&
            Schema::hasColumn('payment_settings', 'qris_static_payload')
        ) {
            $matchesClientMerchant =
                trim((string) $setting->qris_nmid) === 'ID1025375410889' ||
                stripos((string) $setting->qris_merchant_name, 'RIDWAN') !== false ||
                stripos((string) $setting->qris_merchant_name, 'HABACH') !== false;

            if ($matchesClientMerchant) {
                $setting->update([
                    'qris_use_dynamic' => true,
                    'qris_static_payload' => self::DEFAULT_CLIENT_GOPAY_QRIS,
                    'qris_nmid' => $setting->qris_nmid ?: 'ID1025375410889',
                ]);
                $setting->refresh();
            }
        }

        return $setting;
    }
}
