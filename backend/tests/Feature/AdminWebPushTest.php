<?php

namespace Tests\Feature;

use App\Models\Admin;
use App\Models\AdminPushSubscription;
use App\Services\WebPushService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AdminWebPushTest extends TestCase
{
    use RefreshDatabase;

    private function createAdmin(): Admin
    {
        return Admin::create([
            'name' => 'Admin Push',
            'email' => 'adminpush@sebaris.test',
            'password' => bcrypt('secret123'),
            'role' => 'superadmin',
            'is_active' => true,
        ]);
    }

    private function createEcKey()
    {
        $args = ['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC];
        $key = @openssl_pkey_new($args);
        if ($key !== false) {
            return $key;
        }
        $cnf = dirname(PHP_BINARY) . '/extras/ssl/openssl.cnf';
        return openssl_pkey_new(array_merge($args, ['config' => $cnf]));
    }

    public function test_admin_can_fetch_vapid_status_subscribe_and_unsubscribe(): void
    {
        $admin = $this->createAdmin();

        $statusRes = $this->actingAs($admin, 'sanctum')
            ->getJson('/api/admin/push/status')
            ->assertOk();

        $publicKey = $statusRes->json('public_key');
        $this->assertNotEmpty($publicKey);
        $rawPublic = WebPushService::base64UrlDecode($publicKey);
        $this->assertSame(65, strlen($rawPublic));
        $this->assertSame("\x04", $rawPublic[0]);

        $uaKey = $this->createEcKey();
        $uaDetails = openssl_pkey_get_details($uaKey);
        $uaRaw = "\x04"
            . str_pad($uaDetails['ec']['x'], 32, "\x00", STR_PAD_LEFT)
            . str_pad($uaDetails['ec']['y'], 32, "\x00", STR_PAD_LEFT);
        $p256dh = WebPushService::base64UrlEncode($uaRaw);
        $auth = WebPushService::base64UrlEncode(random_bytes(16));
        $endpoint = 'https://fcm.googleapis.com/fcm/send/fake-device-token-123';

        $this->actingAs($admin, 'sanctum')
            ->postJson('/api/admin/push/subscribe', [
                'endpoint' => $endpoint,
                'keys' => [
                    'p256dh' => $p256dh,
                    'auth' => $auth,
                ],
                'device_label' => 'Chrome Android Test',
            ])
            ->assertOk()
            ->assertJsonPath('data.devices_count', 1);

        $this->actingAs($admin, 'sanctum')
            ->getJson('/api/admin/push/status?endpoint=' . urlencode($endpoint))
            ->assertOk()
            ->assertJsonPath('is_current_subscribed', true)
            ->assertJsonPath('devices_count', 1);

        $this->assertDatabaseHas('admin_push_subscriptions', [
            'admin_id' => $admin->id,
            'endpoint' => $endpoint,
        ]);

        $this->actingAs($admin, 'sanctum')
            ->deleteJson('/api/admin/push/unsubscribe', ['endpoint' => $endpoint])
            ->assertOk()
            ->assertJsonPath('devices_count', 0);

        $this->assertSame(0, AdminPushSubscription::count());
    }

    public function test_vapid_jwt_and_rfc8291_aes128gcm_roundtrip_encryption(): void
    {
        $vapid = WebPushService::ensureVapidKeys();
        $jwt = WebPushService::buildVapidJwt('https://fcm.googleapis.com/fcm/send/abc', $vapid['private_pem']);
        $parts = explode('.', $jwt);
        $this->assertCount(3, $parts);
        $this->assertSame(64, strlen(WebPushService::base64UrlDecode($parts[2])));

        $claims = json_decode(WebPushService::base64UrlDecode($parts[1]), true);
        $this->assertSame('https://fcm.googleapis.com', $claims['aud']);

        // Simulate browser subscriber keypair + auth secret and verify full RFC 8291 decryption
        $uaKey = $this->createEcKey();
        $uaDetails = openssl_pkey_get_details($uaKey);
        $uaPublic = "\x04"
            . str_pad($uaDetails['ec']['x'], 32, "\x00", STR_PAD_LEFT)
            . str_pad($uaDetails['ec']['y'], 32, "\x00", STR_PAD_LEFT);
        $authSecret = random_bytes(16);

        $plaintext = json_encode(['title' => 'Vote Masuk', 'body' => '+100 Suara']);
        $binary = WebPushService::encryptPayload(
            $plaintext,
            WebPushService::base64UrlEncode($uaPublic),
            WebPushService::base64UrlEncode($authSecret)
        );

        // Parse RFC 8188 header: salt(16) || rs(4) || idlen(1) || keyid(65) || ciphertext || tag(16)
        $salt = substr($binary, 0, 16);
        $idLen = ord($binary[20]);
        $this->assertSame(65, $idLen);
        $asPublic = substr($binary, 21, 65);
        $cipherAndTag = substr($binary, 21 + 65);
        $tag = substr($cipherAndTag, -16);
        $cipher = substr($cipherAndTag, 0, -16);

        $spkiDer = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $asPublic;
        $asPublicPem = "-----BEGIN PUBLIC KEY-----\n"
            . chunk_split(base64_encode($spkiDer), 64, "\n")
            . "-----END PUBLIC KEY-----\n";

        $sharedSecret = str_pad(openssl_pkey_derive($asPublicPem, $uaKey, 32), 32, "\x00", STR_PAD_LEFT);
        $ikm = hash_hkdf('sha256', $sharedSecret, 32, "WebPush: info\x00" . $uaPublic . $asPublic, $authSecret);
        $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\x00", $salt);
        $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\x00", $salt);

        $decrypted = openssl_decrypt($cipher, 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
        $this->assertSame($plaintext . "\x02", $decrypted);
    }
}
