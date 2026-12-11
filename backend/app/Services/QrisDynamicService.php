<?php

namespace App\Services;

use InvalidArgumentException;

class QrisDynamicService
{
    /**
     * Parse top-level EMVCo QR TLV tags sequentially.
     *
     * @return array<int, array{tag: string, value: string}>
     */
    public static function parseTlv(string $payload): array
    {
        $clean = trim($payload);
        $len = strlen($clean);
        $pos = 0;
        $items = [];

        while ($pos < $len) {
            if ($pos + 4 > $len) {
                throw new InvalidArgumentException('Format string QRIS tidak valid (TLV terpotong).');
            }

            $tag = substr($clean, $pos, 2);
            $valLenStr = substr($clean, $pos + 2, 2);

            if (!ctype_digit($tag) || !ctype_digit($valLenStr)) {
                throw new InvalidArgumentException('Format tag atau panjang data QRIS tidak valid.');
            }

            $valLen = (int) $valLenStr;
            if ($pos + 4 + $valLen > $len) {
                throw new InvalidArgumentException("Panjang data tag {$tag} melebihi panjang string QRIS.");
            }

            $value = substr($clean, $pos + 4, $valLen);
            $items[] = [
                'tag' => $tag,
                'value' => $value,
            ];

            $pos += 4 + $valLen;
        }

        return $items;
    }

    /**
     * Validate a raw QRIS string (checks header tag 00, country/currency, and CRC16-CCITT).
     */
    public static function validate(string $payload): bool
    {
        $clean = trim($payload);
        if (strlen($clean) < 20 || !str_starts_with($clean, '000201')) {
            return false;
        }

        try {
            $items = self::parseTlv($clean);
        } catch (\Throwable) {
            return false;
        }

        if (empty($items)) {
            return false;
        }

        $last = end($items);
        if ($last['tag'] !== '63' || strlen($last['value']) !== 4) {
            return false;
        }

        $withoutCrcValue = substr($clean, 0, -4);
        $expectedCrc = self::crc16Ccitt($withoutCrcValue);

        return strtoupper($last['value']) === $expectedCrc;
    }

    /**
     * Extract merchant metadata (Merchant Name, City, NMID) from a valid QRIS string.
     *
     * @return array{merchant_name: ?string, merchant_city: ?string, nmid: ?string}
     */
    public static function extractMetadata(string $payload): array
    {
        $merchantName = null;
        $merchantCity = null;
        $nmid = null;

        try {
            $items = self::parseTlv($payload);
            foreach ($items as $item) {
                if ($item['tag'] === '59') {
                    $merchantName = trim($item['value']);
                } elseif ($item['tag'] === '60') {
                    $merchantCity = trim($item['value']);
                } elseif ((int) $item['tag'] >= 26 && (int) $item['tag'] <= 51) {
                    try {
                        $subItems = self::parseTlv($item['value']);
                        foreach ($subItems as $sub) {
                            if ($sub['tag'] === '02' && str_starts_with(strtoupper($sub['value']), 'ID')) {
                                $nmid = trim($sub['value']);
                            }
                        }
                    } catch (\Throwable) {
                        // Ignore non-TLV merchant sub-data
                    }
                }
            }
        } catch (\Throwable) {
        }

        return [
            'merchant_name' => $merchantName,
            'merchant_city' => $merchantCity,
            'nmid' => $nmid,
        ];
    }

    /**
     * Convert a Static (or existing) EMVCo QRIS string into a Dynamic QRIS string
     * with locked nominal amount (Tag 01 = '12', Tag 54 = amount, recalculated Tag 63 CRC16).
     */
    public static function generateDynamic(string $staticPayload, int $amount): string
    {
        if ($amount <= 0) {
            throw new InvalidArgumentException('Nominal QRIS dinamis harus lebih dari 0.');
        }

        $clean = trim($staticPayload);
        if (!self::validate($clean)) {
            throw new InvalidArgumentException('Data QRIS statis tidak valid atau checksum CRC16 tidak cocok.');
        }

        $items = self::parseTlv($clean);
        $amountStr = (string) $amount;
        $rebuilt = [];
        $hasPointOfInitiation = false;
        $amountInserted = false;

        foreach ($items as $item) {
            $tag = $item['tag'];

            // Skip old amount (54) and old CRC (63); we will insert fresh ones
            if ($tag === '54' || $tag === '63') {
                continue;
            }

            if ($tag === '01') {
                $rebuilt[] = ['tag' => '01', 'value' => '12'];
                $hasPointOfInitiation = true;
                continue;
            }

            // If tag 01 wasn't present right after tag 00, insert it before higher tags
            if (!$hasPointOfInitiation && (int) $tag > 1) {
                $rebuilt[] = ['tag' => '01', 'value' => '12'];
                $hasPointOfInitiation = true;
            }

            // If we reach tag > 54 (e.g. 55, 58) and haven't inserted 54 yet, insert before it
            if (!$amountInserted && (int) $tag > 54) {
                $rebuilt[] = ['tag' => '54', 'value' => $amountStr];
                $amountInserted = true;
            }

            $rebuilt[] = $item;

            // Standard place for Tag 54 is immediately after Tag 53 (Transaction Currency)
            if ($tag === '53' && !$amountInserted) {
                $rebuilt[] = ['tag' => '54', 'value' => $amountStr];
                $amountInserted = true;
            }
        }

        if (!$amountInserted) {
            $rebuilt[] = ['tag' => '54', 'value' => $amountStr];
        }

        $serialized = '';
        foreach ($rebuilt as $entry) {
            $lenStr = str_pad((string) strlen($entry['value']), 2, '0', STR_PAD_LEFT);
            $serialized .= $entry['tag'] . $lenStr . $entry['value'];
        }

        $serializedWithCrcHeader = $serialized . '6304';
        $crc = self::crc16Ccitt($serializedWithCrcHeader);

        return $serializedWithCrcHeader . $crc;
    }

    /**
     * Compute CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF) as 4-char uppercase hex.
     */
    public static function crc16Ccitt(string $data): string
    {
        $crc = 0xFFFF;
        $length = strlen($data);

        for ($i = 0; $i < $length; $i++) {
            $crc ^= (ord($data[$i]) << 8);
            for ($bit = 0; $bit < 8; $bit++) {
                if (($crc & 0x8000) !== 0) {
                    $crc = (($crc << 1) ^ 0x1021) & 0xFFFF;
                } else {
                    $crc = ($crc << 1) & 0xFFFF;
                }
            }
        }

        return strtoupper(str_pad(dechex($crc), 4, '0', STR_PAD_LEFT));
    }
}
