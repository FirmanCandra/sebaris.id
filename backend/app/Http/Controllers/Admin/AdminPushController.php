<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\AdminPushSubscription;
use App\Services\WebPushService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AdminPushController extends Controller
{
    public function status(Request $request): JsonResponse
    {
        $admin = $request->user();
        $endpoint = $request->string('endpoint')->trim()->toString();

        $myDevices = AdminPushSubscription::query()
            ->where('admin_id', $admin->id)
            ->orderByDesc('updated_at')
            ->get(['id', 'endpoint', 'device_label', 'last_notified_at', 'updated_at']);

        $isCurrentSubscribed = $endpoint !== ''
            ? $myDevices->contains(fn ($d) => $d->endpoint === $endpoint)
            : false;

        return response()->json([
            'public_key' => WebPushService::getPublicKey(),
            'is_current_subscribed' => $isCurrentSubscribed,
            'devices_count' => $myDevices->count(),
            'total_admin_devices' => AdminPushSubscription::query()->count(),
        ]);
    }

    public function subscribe(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'endpoint' => ['required', 'url', 'max:500'],
            'keys.p256dh' => ['required', 'string', 'max:255'],
            'keys.auth' => ['required', 'string', 'max:255'],
            'content_encoding' => ['nullable', 'string', 'max:32'],
            'device_label' => ['nullable', 'string', 'max:150'],
        ]);

        $admin = $request->user();
        $ua = substr((string) $request->userAgent(), 0, 255);

        $sub = AdminPushSubscription::updateOrCreate(
            ['endpoint' => $validated['endpoint']],
            [
                'admin_id' => $admin->id,
                'p256dh' => $validated['keys']['p256dh'],
                'auth' => $validated['keys']['auth'],
                'content_encoding' => $validated['content_encoding'] ?? 'aes128gcm',
                'device_label' => $validated['device_label'] ?: $this->inferDeviceLabel($ua),
                'user_agent' => $ua,
            ]
        );

        return response()->json([
            'message' => 'Notifikasi push Chrome untuk perangkat admin ini berhasil diaktifkan.',
            'data' => [
                'id' => $sub->id,
                'device_label' => $sub->device_label,
                'devices_count' => AdminPushSubscription::where('admin_id', $admin->id)->count(),
            ],
        ]);
    }

    public function unsubscribe(Request $request): JsonResponse
    {
        $endpoint = $request->string('endpoint')->trim()->toString();
        $admin = $request->user();

        if ($endpoint !== '') {
            AdminPushSubscription::where('admin_id', $admin->id)
                ->where('endpoint', $endpoint)
                ->delete();
        }

        return response()->json([
            'message' => 'Notifikasi push untuk perangkat ini dinonaktifkan.',
            'devices_count' => AdminPushSubscription::where('admin_id', $admin->id)->count(),
        ]);
    }

    public function sendTest(Request $request): JsonResponse
    {
        $admin = $request->user();

        $result = WebPushService::sendToAdmins([
            'title' => 'Tes Notifikasi HP Admin Sebaris.id',
            'body' => 'Berhasil! Notifikasi voting & bukti bayar akan muncul di HP ini meski Chrome ditutup.',
            'url' => '/admin/payments',
            'tag' => 'sebaris-admin-test-' . time(),
            'event_type' => 'test',
            'timestamp' => now()->timestamp * 1000,
        ], $admin->id);

        if ($result['sent'] === 0) {
            return response()->json([
                'message' => 'Tidak ada perangkat aktif yang berhasil dikirimi notifikasi. Pastikan notifikasi HP sudah diaktifkan di perangkat ini.',
                'result' => $result,
            ], 422);
        }

        return response()->json([
            'message' => "Tes notifikasi berhasil dikirim ke {$result['sent']} perangkat admin!",
            'result' => $result,
        ]);
    }

    private function inferDeviceLabel(string $ua): string
    {
        if (stripos($ua, 'Android') !== false) return 'Chrome Android';
        if (stripos($ua, 'iPhone') !== false || stripos($ua, 'iPad') !== false) return 'iPhone / iPad PWA';
        if (stripos($ua, 'Windows') !== false) return 'Desktop Windows';
        if (stripos($ua, 'Mac') !== false) return 'Desktop Mac';
        return 'Perangkat Admin';
    }
}
