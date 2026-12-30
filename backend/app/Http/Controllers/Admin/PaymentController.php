<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Mail\VoteConfirmationMail;
use App\Models\BankAccount;
use App\Models\Category;
use App\Models\Event;
use App\Models\Finalist;
use App\Models\PaymentSetting;
use App\Models\Vote;
use App\Services\DokuCheckoutService;
use App\Services\FonnteService;
use App\Services\ImageOptimizer;
use App\Services\IpaymuCheckoutService;
use App\Services\QrisDynamicService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;

class PaymentController extends Controller
{
    private function resolvePublicUrl(Request $request, ?string $path): ?string
    {
        if (!$path) {
            return null;
        }
        if (filter_var($path, FILTER_VALIDATE_URL)) {
            return $path;
        }

        $host = rtrim($request->getSchemeAndHttpHost(), '/');
        return $host . '/storage/' . ltrim($path, '/');
    }

    private function formatPaymentRow(Request $request, Vote $vote): array
    {
        $host = rtrim($request->getSchemeAndHttpHost(), '/');

        return [
            'id' => $vote->id,
            'reference_id' => $vote->reference_id,
            'receipt_url' => $vote->reference_id ? "{$host}/bukti/{$vote->reference_id}" : null,
            'voter_name' => $vote->voter_name,
            'voter_contact' => $vote->voter_contact,
            'voter_whatsapp' => $vote->voter_whatsapp,
            'sender_name' => $vote->sender_name,
            'is_anonymous' => (bool) $vote->is_anonymous,
            'message' => $vote->message,
            'vote_amount' => $vote->vote_amount,
            'total_price' => $vote->total_price,
            'payment_method' => $vote->payment_method,
            'payment_destination_label' => $vote->payment_destination_label,
            'payment_proof_url' => $this->resolvePublicUrl($request, $vote->payment_proof),
            'payment_proof_uploaded_at' => $vote->payment_proof_uploaded_at?->toISOString(),
            'status' => $vote->status,
            'rejection_reason' => $vote->rejection_reason,
            'paid_at' => $vote->paid_at?->toISOString(),
            'approved_at' => $vote->approved_at?->toISOString(),
            'rejected_at' => $vote->rejected_at?->toISOString(),
            'approved_by_name' => $vote->approvedByAdmin?->name,
            'expires_at' => $vote->expires_at?->toISOString(),
            'created_at' => $vote->created_at?->toISOString(),
            'finalist' => $vote->finalist ? [
                'id' => $vote->finalist->id,
                'name' => $vote->finalist->name,
                'photo' => $this->resolvePublicUrl($request, $vote->finalist->photo),
            ] : null,
            'category' => $vote->finalist?->category ? [
                'id' => $vote->finalist->category->id,
                'name' => $vote->finalist->category->name,
                'price_per_vote' => $vote->finalist->category->price_per_vote ?? 1000,
            ] : null,
            'event' => $vote->finalist?->category?->event ? [
                'id' => $vote->finalist->category->event->id,
                'name' => $vote->finalist->category->event->name,
            ] : null,
        ];
    }

    private function formatQrisSettingResponse(Request $request, PaymentSetting $setting): array
    {
        $staticPayload = $setting->qris_static_payload ?? '';
        $isValidPayload = $staticPayload !== '' && QrisDynamicService::validate($staticPayload);
        $sampleDynamicPayload = null;

        if ($isValidPayload) {
            try {
                $sampleDynamicPayload = QrisDynamicService::generateDynamic($staticPayload, 50000);
            } catch (\Throwable) {
                $sampleDynamicPayload = null;
            }
        }

        return [
            'enabled' => (bool) $setting->qris_enabled,
            'use_dynamic' => (bool) ($setting->qris_use_dynamic ?? true),
            'static_payload' => $staticPayload,
            'is_payload_valid' => $isValidPayload,
            'sample_dynamic_payload' => $sampleDynamicPayload,
            'image_path' => $setting->qris_image,
            'image_url' => $this->resolvePublicUrl($request, $setting->qris_image),
            'merchant_name' => $setting->qris_merchant_name ?? '',
            'nmid' => $setting->qris_nmid ?? '',
            'payment_instructions' => $setting->payment_instructions ?? '',
        ];
    }

    public function index(Request $request): JsonResponse
    {
        $status = $request->string('status', 'all')->toString();
        $eventId = $request->filled('event_id') ? $request->integer('event_id') : null;
        $categoryId = $request->filled('category_id') ? $request->integer('category_id') : null;
        $paymentMethod = $request->string('payment_method', '')->trim()->toString();
        $search = $request->string('search', '')->trim()->toString();

        // Auto-sync recent pending DOKU & iPaymu transactions before listing so paid orders confirm automatically
        DokuCheckoutService::syncRecentPendingVotes($categoryId, 8);
        IpaymuCheckoutService::syncRecentPendingVotes($categoryId, 8);

        $baseQuery = Vote::query()->where('type', 'paid');

        if ($eventId) {
            $baseQuery->whereHas('finalist.category', fn ($q) => $q->where('event_id', $eventId));
        }
        if ($categoryId) {
            $baseQuery->whereHas('finalist', fn ($q) => $q->where('category_id', $categoryId));
        }

        if ($paymentMethod !== '') {
            $baseQuery->where('payment_method', $paymentMethod);
        }

        if ($search !== '') {
            $baseQuery->where(function ($q) use ($search) {
                $q->where('reference_id', 'like', "%{$search}%")
                    ->orWhere('voter_name', 'like', "%{$search}%")
                    ->orWhere('voter_contact', 'like', "%{$search}%")
                    ->orWhere('voter_whatsapp', 'like', "%{$search}%")
                    ->orWhere('sender_name', 'like', "%{$search}%");
            });
        }

        $counts = [
            'all' => (clone $baseQuery)->count(),
            'waiting_approval' => (clone $baseQuery)->where('status', 'waiting_approval')->count(),
            'pending' => (clone $baseQuery)->where('status', 'pending')->count(),
            'confirmed' => (clone $baseQuery)->where('status', 'confirmed')->count(),
            'rejected' => (clone $baseQuery)->where('status', 'rejected')->count(),
            'confirmed_revenue' => (int) (clone $baseQuery)->where('status', 'confirmed')->sum('total_price'),
            'confirmed_votes' => (int) (clone $baseQuery)->where('status', 'confirmed')->sum('vote_amount'),
        ];

        $listQuery = (clone $baseQuery)->with([
            'finalist:id,category_id,name,photo',
            'finalist.category:id,event_id,name,price_per_vote',
            'finalist.category.event:id,name',
            'approvedByAdmin:id,name',
        ]);

        if (in_array($status, ['waiting_approval', 'pending', 'confirmed', 'rejected'], true)) {
            $listQuery->where('status', $status)->orderByDesc('created_at')->orderByDesc('id');
        } else {
            // In 'all' tab, hide abandoned unpaid 'pending' rows that have no payment proof uploaded
            $listQuery
                ->where(function ($q) {
                    $q->where('status', '!=', 'pending')
                        ->orWhereNotNull('payment_proof');
                })
                ->orderByDesc('created_at')
                ->orderByDesc('id');
        }

        $perPage = min(50, max(1, $request->integer('per_page', 20)));
        $paginated = $listQuery->paginate($perPage);

        $rows = collect($paginated->items())->map(fn (Vote $v) => $this->formatPaymentRow($request, $v))->values();

        $waitingByEvent = Vote::query()
            ->where('votes.type', 'paid')
            ->where('votes.status', 'waiting_approval')
            ->join('finalists', 'votes.finalist_id', '=', 'finalists.id')
            ->join('categories', 'finalists.category_id', '=', 'categories.id')
            ->whereNotNull('categories.event_id')
            ->selectRaw('categories.event_id as event_id, COUNT(*) as cnt')
            ->groupBy('categories.event_id')
            ->pluck('cnt', 'event_id');

        $nowWib = now('Asia/Jakarta');
        $eventOptions = Event::select('id', 'name', 'status', 'start_date', 'end_date', 'end_time')
            ->orderByDesc('id')
            ->get()
            ->map(function (Event $ev) use ($waitingByEvent, $nowWib) {
                $endTime = substr(trim((string) ($ev->end_time ?: '23:59')), 0, 5) ?: '23:59';
                $endsAt = $ev->end_date
                    ? \Carbon\Carbon::createFromFormat('Y-m-d H:i:s', $ev->end_date->toDateString() . ' ' . $endTime . ':59', 'Asia/Jakarta')
                    : null;
                $isOngoing = ($ev->status ?? 'active') === 'active' && (!$endsAt || $nowWib->lte($endsAt));

                return [
                    'id' => $ev->id,
                    'name' => $ev->name,
                    'status' => $ev->status,
                    'end_date' => $ev->end_date?->toDateString(),
                    'end_time' => $endTime,
                    'is_ongoing' => $isOngoing,
                    'waiting_approval_count' => (int) ($waitingByEvent[$ev->id] ?? 0),
                ];
            })
            ->sortByDesc(fn ($ev) => ($ev['is_ongoing'] ? 1000000 : 0) + $ev['id'])
            ->values();

        return response()->json([
            'data' => $rows,
            'meta' => [
                'current_page' => $paginated->currentPage(),
                'last_page' => $paginated->lastPage(),
                'total' => $paginated->total(),
            ],
            'counts' => $counts,
            'filters' => [
                'events' => $eventOptions,
                'categories' => Category::select('id', 'name', 'event_id')->orderBy('name')->get(),
            ],
        ]);
    }

    public function approve(Request $request, Vote $vote): JsonResponse
    {
        if ($vote->type !== 'paid') {
            return response()->json(['message' => 'Hanya transaksi vote berbayar yang memerlukan persetujuan manual.'], 422);
        }

        $admin = $request->user();

        $approvedVote = DB::transaction(function () use ($vote, $admin) {
            $lockedVote = Vote::query()
                ->with(['finalist.category', 'user'])
                ->lockForUpdate()
                ->findOrFail($vote->id);

            if ($lockedVote->status === 'confirmed') {
                throw ValidationException::withMessages([
                    'status' => 'Pembayaran ini sudah disetujui sebelumnya.',
                ]);
            }

            $finalist = Finalist::query()
                ->lockForUpdate()
                ->findOrFail($lockedVote->finalist_id);

            $now = now();
            $lockedVote->update([
                'status' => 'confirmed',
                'paid_at' => $now,
                'approved_by' => $admin?->id,
                'approved_at' => $now,
                'rejection_reason' => null,
                'rejected_at' => null,
            ]);

            $finalist->increment('vote_count', $lockedVote->vote_amount);

            Cache::forget("public.finalists.{$finalist->category_id}");
            Cache::forget('public.categories.top_champions');
            Cache::forget('public.categories.all');
            Cache::forget('public.events');

            return $lockedVote->fresh(['finalist.category.event', 'approvedByAdmin', 'user']);
        });

        $contact = $approvedVote->voter_contact ?? '';
        $targetEmail = filter_var($contact, FILTER_VALIDATE_EMAIL) ? $contact : ($approvedVote->user?->email ?? null);
        if ($targetEmail && filter_var($targetEmail, FILTER_VALIDATE_EMAIL)) {
            try {
                Mail::to($targetEmail)->send(new VoteConfirmationMail($approvedVote));
            } catch (\Throwable $mailErr) {
                Log::warning("Gagal mengirim email konfirmasi pembayaran manual ke {$targetEmail}: " . $mailErr->getMessage());
            }
        }

        FonnteService::sendVoteConfirmedNotification($approvedVote);

        return response()->json([
            'message' => "Pembayaran {$approvedVote->reference_id} disetujui! +{$approvedVote->vote_amount} suara telah ditambahkan ke {$approvedVote->finalist?->name}.",
            'data' => $this->formatPaymentRow($request, $approvedVote),
        ]);
    }

    public function adjust(Request $request, Vote $vote): JsonResponse
    {
        if ($vote->type !== 'paid') {
            return response()->json(['message' => 'Hanya transaksi vote berbayar yang dapat disesuaikan nominalnya.'], 422);
        }

        $validated = $request->validate([
            'total_price' => ['required', 'integer', 'min:100', 'max:1000000000'],
            'vote_amount' => ['required', 'integer', 'min:1', 'max:1000000'],
        ], [
            'total_price.required' => 'Nominal pembayaran wajib diisi.',
            'total_price.min' => 'Nominal pembayaran minimal Rp 100.',
            'vote_amount.required' => 'Jumlah suara wajib diisi.',
            'vote_amount.min' => 'Jumlah suara minimal 1.',
        ]);

        $newPrice = (int) $validated['total_price'];
        $newAmount = (int) $validated['vote_amount'];

        $result = DB::transaction(function () use ($vote, $newPrice, $newAmount) {
            $lockedVote = Vote::query()
                ->with(['finalist.category', 'user'])
                ->lockForUpdate()
                ->findOrFail($vote->id);

            $oldAmount = (int) $lockedVote->vote_amount;
            $delta = $newAmount - $oldAmount;

            $lockedVote->update([
                'total_price' => $newPrice,
                'vote_amount' => $newAmount,
            ]);

            if ($lockedVote->status === 'confirmed' && $delta !== 0) {
                $finalist = Finalist::query()
                    ->lockForUpdate()
                    ->findOrFail($lockedVote->finalist_id);

                $nextCount = max(0, (int) $finalist->vote_count + $delta);
                $finalist->update(['vote_count' => $nextCount]);

                Cache::forget("public.finalists.{$finalist->category_id}");
                Cache::forget('public.categories.top_champions');
                Cache::forget('public.categories.all');
                Cache::forget('public.events');
            }

            return [
                'vote' => $lockedVote->fresh(['finalist.category.event', 'approvedByAdmin', 'user']),
                'delta' => $delta,
            ];
        });

        $updatedVote = $result['vote'];
        $delta = $result['delta'];
        $deltaText = $updatedVote->status === 'confirmed'
            ? ($delta > 0 ? " (+{$delta} suara ditambahkan ke kandidat)" : ($delta < 0 ? " ({$delta} suara dikoreksi pada kandidat)" : ''))
            : '';

        return response()->json([
            'message' => "Transaksi {$updatedVote->reference_id} diperbarui menjadi {$updatedVote->vote_amount} suara (Rp " . number_format($updatedVote->total_price, 0, ',', '.') . "){$deltaText}.",
            'data' => $this->formatPaymentRow($request, $updatedVote),
        ]);
    }

    public function reject(Request $request, Vote $vote): JsonResponse
    {
        if ($vote->type !== 'paid') {
            return response()->json(['message' => 'Hanya transaksi vote berbayar yang dapat ditolak.'], 422);
        }

        $validated = $request->validate([
            'rejection_reason' => ['required', 'string', 'max:500'],
        ], [
            'rejection_reason.required' => 'Mohon isi alasan penolakan agar pemilih mengetahui kendalanya.',
        ]);

        $admin = $request->user();

        $rejectedVote = DB::transaction(function () use ($vote, $validated, $admin) {
            $lockedVote = Vote::query()
                ->lockForUpdate()
                ->findOrFail($vote->id);

            if ($lockedVote->status === 'confirmed') {
                throw ValidationException::withMessages([
                    'status' => 'Pembayaran yang sudah disetujui dan masuk ke suara tidak dapat ditolak.',
                ]);
            }

            $lockedVote->update([
                'status' => 'rejected',
                'rejection_reason' => trim($validated['rejection_reason']),
                'approved_by' => $admin?->id,
                'rejected_at' => now(),
            ]);

            return $lockedVote->fresh(['finalist.category.event', 'approvedByAdmin']);
        });

        return response()->json([
            'message' => "Pembayaran {$rejectedVote->reference_id} ditolak.",
            'data' => $this->formatPaymentRow($request, $rejectedVote),
        ]);
    }

    // ─── Payment Settings (Dynamic/Static QRIS & Bank Accounts CRUD) ────────────

    private function formatIntegrationsResponse(PaymentSetting $setting): array
    {
        $fonnteToken = (string) ($setting->fonnte_token ?? '');
        $dokuSecret = (string) ($setting->doku_secret_key ?? '');
        $ipaymuKey = (string) ($setting->ipaymu_api_key ?? '');

        return [
            'fonnte_enabled' => (bool) ($setting->fonnte_enabled ?? false),
            'has_fonnte_token' => $fonnteToken !== '' || !empty(config('services.fonnte.token')),
            'fonnte_token_masked' => $fonnteToken !== ''
                ? substr($fonnteToken, 0, 4) . str_repeat('*', max(4, strlen($fonnteToken) - 8)) . substr($fonnteToken, -4)
                : '',
            'doku_enabled' => (bool) ($setting->doku_enabled ?? false),
            'doku_client_id' => (string) ($setting->doku_client_id ?? ''),
            'has_doku_secret_key' => $dokuSecret !== '' || !empty(config('services.doku.secret_key')),
            'doku_secret_key_masked' => $dokuSecret !== ''
                ? substr($dokuSecret, 0, 5) . str_repeat('*', max(4, strlen($dokuSecret) - 9)) . substr($dokuSecret, -4)
                : '',
            'doku_is_production' => (bool) ($setting->doku_is_production ?? true),
            'ipaymu_enabled' => (bool) ($setting->ipaymu_enabled ?? false),
            'ipaymu_va' => (string) ($setting->ipaymu_va ?? ''),
            'has_ipaymu_api_key' => $ipaymuKey !== '' || !empty(config('services.ipaymu.api_key')),
            'ipaymu_api_key_masked' => $ipaymuKey !== ''
                ? substr($ipaymuKey, 0, 5) . str_repeat('*', max(4, strlen($ipaymuKey) - 9)) . substr($ipaymuKey, -4)
                : '',
            'ipaymu_is_production' => (bool) ($setting->ipaymu_is_production ?? true),
            'fonnte_device_status' => FonnteService::getDeviceStatus(),
        ];
    }

    public function settings(Request $request): JsonResponse
    {
        $setting = PaymentSetting::current();
        $banks = BankAccount::query()->ordered()->get();

        return response()->json([
            'qris' => $this->formatQrisSettingResponse($request, $setting),
            'bank_accounts' => $banks,
            'integrations' => $this->formatIntegrationsResponse($setting),
        ]);
    }

    public function updateIntegrations(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'fonnte_enabled' => ['nullable', 'boolean'],
            'fonnte_token' => ['nullable', 'string', 'max:255'],
            'doku_enabled' => ['nullable', 'boolean'],
            'doku_client_id' => ['nullable', 'string', 'max:150'],
            'doku_secret_key' => ['nullable', 'string', 'max:255'],
            'doku_is_production' => ['nullable', 'boolean'],
            'ipaymu_enabled' => ['nullable', 'boolean'],
            'ipaymu_va' => ['nullable', 'string', 'max:64'],
            'ipaymu_api_key' => ['nullable', 'string', 'max:255'],
            'ipaymu_is_production' => ['nullable', 'boolean'],
        ]);

        $setting = PaymentSetting::current();

        $updates = [];
        if (array_key_exists('fonnte_enabled', $validated)) {
            $updates['fonnte_enabled'] = (bool) $validated['fonnte_enabled'];
        }
        if (!empty($validated['fonnte_token'])) {
            $updates['fonnte_token'] = trim($validated['fonnte_token']);
            // Always auto-activate Fonnte when a fresh device token is provided
            $updates['fonnte_enabled'] = true;
        }
        if (array_key_exists('doku_enabled', $validated)) {
            $updates['doku_enabled'] = (bool) $validated['doku_enabled'];
        }
        if (array_key_exists('doku_client_id', $validated)) {
            $updates['doku_client_id'] = trim((string) $validated['doku_client_id']) ?: null;
        }
        if (!empty($validated['doku_secret_key'])) {
            $updates['doku_secret_key'] = trim($validated['doku_secret_key']);
            $updates['doku_enabled'] = true;
        }
        if (array_key_exists('doku_is_production', $validated)) {
            $updates['doku_is_production'] = (bool) $validated['doku_is_production'];
        }
        if (array_key_exists('ipaymu_enabled', $validated)) {
            $updates['ipaymu_enabled'] = (bool) $validated['ipaymu_enabled'];
        }
        if (array_key_exists('ipaymu_va', $validated)) {
            $updates['ipaymu_va'] = trim((string) $validated['ipaymu_va']) ?: null;
        }
        if (!empty($validated['ipaymu_api_key'])) {
            $updates['ipaymu_api_key'] = trim($validated['ipaymu_api_key']);
        }
        if (array_key_exists('ipaymu_is_production', $validated)) {
            $updates['ipaymu_is_production'] = (bool) $validated['ipaymu_is_production'];
        }

        if (!empty($updates)) {
            $setting->update($updates);
        }

        $fresh = $setting->fresh();

        return response()->json([
            'message' => 'Pengaturan integrasi WhatsApp Fonnte, iPaymu & DOKU berhasil disimpan.',
            'integrations' => $this->formatIntegrationsResponse($fresh),
        ]);
    }

    public function testIpaymu(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'va' => ['nullable', 'string', 'max:64'],
            'api_key' => ['nullable', 'string', 'max:255'],
            'is_production' => ['nullable', 'boolean'],
        ]);

        try {
            $result = IpaymuCheckoutService::testConnection(
                $validated['va'] ?? null,
                $validated['api_key'] ?? null,
                array_key_exists('is_production', $validated) ? (bool) $validated['is_production'] : null
            );

            if (!$result['credentials_valid']) {
                return response()->json($result, 422);
            }

            return response()->json($result);
        } catch (\Throwable $e) {
            return response()->json([
                'credentials_valid' => false,
                'ip_whitelisted' => false,
                'message' => $e->getMessage(),
            ], 422);
        }
    }

    public function testFonnte(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'target_phone' => ['required', 'string', 'min:9', 'max:25'],
            'token' => ['nullable', 'string', 'max:255'],
        ], [
            'target_phone.required' => 'Masukkan nomor WhatsApp tujuan untuk uji coba.',
        ]);

        $providedToken = !empty($validated['token']) ? trim($validated['token']) : null;

        $res = FonnteService::sendMessage(
            $validated['target_phone'],
            "*TEST SEBARIS.ID - FONNTE TERHUBUNG*\n\nNotifikasi WhatsApp otomatis dari Sebaris.id berhasil terhubung dan siap mengirim E-Receipt pemilih.",
            $providedToken
        );

        if (!$res['ok']) {
            return response()->json([
                'message' => $res['message'] ?? 'Gagal mengirim pesan uji coba Fonnte.',
            ], 422);
        }

        // Persist token & enable automatically if admin tested with a new token before clicking Save
        if ($providedToken) {
            PaymentSetting::current()->update([
                'fonnte_token' => $providedToken,
                'fonnte_enabled' => true,
            ]);
        } else {
            $setting = PaymentSetting::current();
            if (!empty($setting->fonnte_token) && !$setting->fonnte_enabled) {
                $setting->update(['fonnte_enabled' => true]);
            }
        }

        return response()->json([
            'message' => 'Pesan WhatsApp uji coba berhasil dikirim ke ' . $validated['target_phone'] . ' (Notifikasi Fonnte otomatis aktif)!',
            'integrations' => $this->formatIntegrationsResponse(PaymentSetting::current()->fresh()),
        ]);
    }

    public function resendWhatsapp(Vote $vote): JsonResponse
    {
        if ($vote->status !== 'confirmed') {
            return response()->json([
                'message' => 'Hanya suara yang sudah disetujui/lunas yang dapat dikirimkan E-Receipt WhatsApp.',
            ], 422);
        }

        $res = FonnteService::sendVoteConfirmedNotification($vote, true);

        if (!$res['ok']) {
            return response()->json([
                'message' => $res['message'] ?? 'Gagal mengirim pesan WhatsApp via Fonnte.',
            ], 422);
        }

        return response()->json([
            'message' => "E-Receipt WhatsApp untuk {$vote->reference_id} berhasil dikirim otomatis via Fonnte!",
        ]);
    }

    public function notifications(): JsonResponse
    {
        // Background sync pending DOKU & iPaymu payments (throttled max once every 8s)
        DokuCheckoutService::syncRecentPendingVotes(null, 6);
        IpaymuCheckoutService::syncRecentPendingVotes(null, 6);

        $waitingApprovalCount = Vote::query()
            ->where('type', 'paid')
            ->where('status', 'waiting_approval')
            ->count();

        $pendingProposalsCount = 0;
        try {
            if (\Illuminate\Support\Facades\Schema::hasTable('event_registrations')) {
                $pendingProposalsCount = DB::table('event_registrations')
                    ->where('status', 'pending')
                    ->count();
            }
        } catch (\Throwable) {
        }

        $recentConfirmed = Vote::query()
            ->with(['finalist:id,category_id,name', 'finalist.category:id,name'])
            ->where('status', 'confirmed')
            ->orderByRaw('COALESCE(paid_at, created_at) DESC')
            ->orderByDesc('id')
            ->limit(10)
            ->get()
            ->map(fn (Vote $v) => [
                'id' => $v->id,
                'reference_id' => $v->reference_id,
                'voter_name' => $v->voter_name,
                'vote_amount' => (int) $v->vote_amount,
                'total_price' => (int) ($v->total_price ?? 0),
                'type' => $v->type,
                'payment_method' => $v->payment_method,
                'payment_destination_label' => $v->payment_destination_label,
                'finalist_name' => $v->finalist?->name ?? 'Kandidat',
                'category_name' => $v->finalist?->category?->name ?? 'Kategori',
                'paid_at' => ($v->paid_at ?? $v->created_at)?->toISOString(),
            ])
            ->values();

        return response()->json([
            'waiting_approval_count' => $waitingApprovalCount,
            'pending_proposals_count' => $pendingProposalsCount,
            'recent_confirmed_votes' => $recentConfirmed,
        ]);
    }

    public function syncDoku(Request $request): JsonResponse
    {
        $dokuReady = DokuCheckoutService::isConfigured();
        $ipaymuReady = IpaymuCheckoutService::isConfigured();

        if (!$dokuReady && !$ipaymuReady) {
            return response()->json([
                'message' => 'Integrasi Payment Gateway (iPaymu / DOKU) belum diaktifkan.',
                'confirmed_count' => 0,
            ], 422);
        }

        $categoryId = $request->filled('category_id') ? $request->integer('category_id') : null;
        $confirmedCount = 0;
        if ($dokuReady) {
            $confirmedCount += DokuCheckoutService::syncRecentPendingVotes($categoryId, 20, true);
        }
        if ($ipaymuReady) {
            $confirmedCount += IpaymuCheckoutService::syncRecentPendingVotes($categoryId, 20, true);
        }

        return response()->json([
            'message' => $confirmedCount > 0
                ? "Sinkronisasi selesai: {$confirmedCount} pembayaran otomatis berhasil dikonfirmasi!"
                : 'Sinkronisasi selesai: belum ada pembayaran gateway pending baru yang berstatus lunas.',
            'confirmed_count' => $confirmedCount,
        ]);
    }

    public function updateQris(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'qris_image' => ['nullable', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
            'qris_enabled' => ['nullable'],
            'qris_use_dynamic' => ['nullable'],
            'qris_static_payload' => ['nullable', 'string', 'max:2000'],
            'qris_merchant_name' => ['nullable', 'string', 'max:150'],
            'qris_nmid' => ['nullable', 'string', 'max:100'],
            'payment_instructions' => ['nullable', 'string', 'max:1000'],
        ], [
            'qris_image.image' => 'File QRIS harus berupa gambar (JPG, PNG, atau WEBP).',
            'qris_image.max' => 'Ukuran gambar QRIS maksimal 5 MB.',
        ]);

        $setting = PaymentSetting::current();

        $wantsEnabled = array_key_exists('qris_enabled', $validated)
            ? filter_var($validated['qris_enabled'], FILTER_VALIDATE_BOOLEAN)
            : $setting->qris_enabled;

        $wantsDynamic = array_key_exists('qris_use_dynamic', $validated)
            ? filter_var($validated['qris_use_dynamic'], FILTER_VALIDATE_BOOLEAN)
            : ($setting->qris_use_dynamic ?? true);

        $staticPayload = array_key_exists('qris_static_payload', $validated)
            ? trim((string) $validated['qris_static_payload'])
            : ($setting->qris_static_payload ?? '');

        if ($staticPayload !== '' && !QrisDynamicService::validate($staticPayload)) {
            return response()->json([
                'message' => 'Format string Data QRIS Statis tidak valid atau checksum CRC16 salah. Pastikan menyalin seluruh teks dari 000201... sampai 4 karakter terakhir.',
                'errors' => ['qris_static_payload' => ['String QRIS tidak valid (checksum CRC16 tidak cocok).']],
            ], 422);
        }

        $imagePath = $setting->qris_image;

        if ($request->hasFile('qris_image')) {
            if ($imagePath && Storage::disk('public')->exists($imagePath)) {
                Storage::disk('public')->delete($imagePath);
            }
            $imagePath = ImageOptimizer::storeOptimized($request->file('qris_image'), 'payment_qris', 1200, 88);
            if (!array_key_exists('qris_enabled', $validated)) {
                $wantsEnabled = true;
            }
        }

        if ($staticPayload !== '' && !array_key_exists('qris_enabled', $validated)) {
            $wantsEnabled = true;
        }

        if ($wantsEnabled && !$imagePath && $staticPayload === '') {
            return response()->json([
                'message' => 'Silakan isi Data String QRIS Statis atau unggah gambar QRIS terlebih dahulu sebelum mengaktifkan pembayaran QRIS.',
                'errors' => ['qris_image' => ['Data QRIS atau Gambar QRIS wajib diisi terlebih dahulu.']],
            ], 422);
        }

        $extracted = $staticPayload !== ''
            ? QrisDynamicService::extractMetadata($staticPayload)
            : ['merchant_name' => null, 'nmid' => null];

        $merchantName = array_key_exists('qris_merchant_name', $validated)
            ? (trim((string) $validated['qris_merchant_name']) ?: ($extracted['merchant_name'] ?? null))
            : ($setting->qris_merchant_name ?: ($extracted['merchant_name'] ?? null));

        $nmid = array_key_exists('qris_nmid', $validated)
            ? (trim((string) $validated['qris_nmid']) ?: ($extracted['nmid'] ?? null))
            : ($setting->qris_nmid ?: ($extracted['nmid'] ?? null));

        $setting->update([
            'qris_enabled' => $wantsEnabled,
            'qris_use_dynamic' => $wantsDynamic,
            'qris_image' => $imagePath,
            'qris_static_payload' => $staticPayload !== '' ? $staticPayload : null,
            'qris_merchant_name' => $merchantName,
            'qris_nmid' => $nmid,
            'payment_instructions' => array_key_exists('payment_instructions', $validated)
                ? ($validated['payment_instructions'] ?: null)
                : $setting->payment_instructions,
        ]);

        $fresh = $setting->fresh();

        return response()->json([
            'message' => 'Pengaturan QRIS berhasil disimpan.',
            'qris' => $this->formatQrisSettingResponse($request, $fresh),
        ]);
    }

    public function deleteQrisImage(Request $request): JsonResponse
    {
        $setting = PaymentSetting::current();

        if ($setting->qris_image && Storage::disk('public')->exists($setting->qris_image)) {
            Storage::disk('public')->delete($setting->qris_image);
        }

        $hasStaticPayload = !empty($setting->qris_static_payload) && QrisDynamicService::validate($setting->qris_static_payload);

        $setting->update([
            'qris_image' => null,
            'qris_enabled' => $hasStaticPayload ? $setting->qris_enabled : false,
        ]);

        return response()->json([
            'message' => $hasStaticPayload
                ? 'Gambar poster QRIS dihapus. QRIS Dinamis tetap aktif menggunakan Data String QRIS.'
                : 'Gambar QRIS berhasil dihapus dan metode QRIS dinonaktifkan.',
            'qris' => $this->formatQrisSettingResponse($request, $setting->fresh()),
        ]);
    }

    public function storeBankAccount(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'bank_name' => ['required', 'string', 'max:100'],
            'account_number' => ['required', 'string', 'max:100'],
            'account_name' => ['required', 'string', 'max:150'],
            'is_active' => ['nullable', 'boolean'],
            'sort_order' => ['nullable', 'integer', 'min:1'],
        ], [
            'bank_name.required' => 'Nama bank wajib diisi (misal: BCA, BRI, Mandiri).',
            'account_number.required' => 'Nomor rekening wajib diisi.',
            'account_name.required' => 'Nama pemilik rekening wajib diisi.',
        ]);

        $bank = BankAccount::create([
            'bank_name' => trim($validated['bank_name']),
            'account_number' => trim($validated['account_number']),
            'account_name' => trim($validated['account_name']),
            'is_active' => $validated['is_active'] ?? true,
            'sort_order' => $validated['sort_order'] ?? ((BankAccount::max('sort_order') ?? 0) + 1),
        ]);

        return response()->json([
            'message' => 'Rekening bank berhasil ditambahkan.',
            'data' => $bank,
        ], Response::HTTP_CREATED);
    }

    public function updateBankAccount(Request $request, BankAccount $bankAccount): JsonResponse
    {
        $validated = $request->validate([
            'bank_name' => ['sometimes', 'required', 'string', 'max:100'],
            'account_number' => ['sometimes', 'required', 'string', 'max:100'],
            'account_name' => ['sometimes', 'required', 'string', 'max:150'],
            'is_active' => ['nullable', 'boolean'],
            'sort_order' => ['nullable', 'integer', 'min:1'],
        ]);

        $data = [];
        if (isset($validated['bank_name'])) {
            $data['bank_name'] = trim($validated['bank_name']);
        }
        if (isset($validated['account_number'])) {
            $data['account_number'] = trim($validated['account_number']);
        }
        if (isset($validated['account_name'])) {
            $data['account_name'] = trim($validated['account_name']);
        }
        if (array_key_exists('is_active', $validated)) {
            $data['is_active'] = (bool) $validated['is_active'];
        }
        if (isset($validated['sort_order'])) {
            $data['sort_order'] = (int) $validated['sort_order'];
        }

        $bankAccount->update($data);

        return response()->json([
            'message' => 'Rekening bank berhasil diperbarui.',
            'data' => $bankAccount->fresh(),
        ]);
    }

    public function destroyBankAccount(BankAccount $bankAccount): Response
    {
        $bankAccount->delete();

        return response()->noContent();
    }
}
