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
use App\Services\ImageOptimizer;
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
        return [
            'id' => $vote->id,
            'reference_id' => $vote->reference_id,
            'voter_name' => $vote->voter_name,
            'voter_contact' => $vote->voter_contact,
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
            ] : null,
            'event' => $vote->finalist?->category?->event ? [
                'id' => $vote->finalist->category->event->id,
                'name' => $vote->finalist->category->event->name,
            ] : null,
        ];
    }

    public function index(Request $request): JsonResponse
    {
        $status = $request->string('status', 'all')->toString();
        $eventId = $request->filled('event_id') ? $request->integer('event_id') : null;
        $categoryId = $request->filled('category_id') ? $request->integer('category_id') : null;
        $paymentMethod = $request->string('payment_method', '')->trim()->toString();
        $search = $request->string('search', '')->trim()->toString();

        $baseQuery = Vote::query()->where('type', 'paid');

        if ($categoryId) {
            $baseQuery->whereHas('finalist', fn ($q) => $q->where('category_id', $categoryId));
        } elseif ($eventId) {
            $baseQuery->whereHas('finalist.category', fn ($q) => $q->where('event_id', $eventId));
        }

        if ($paymentMethod !== '') {
            $baseQuery->where('payment_method', $paymentMethod);
        }

        if ($search !== '') {
            $baseQuery->where(function ($q) use ($search) {
                $q->where('reference_id', 'like', "%{$search}%")
                    ->orWhere('voter_name', 'like', "%{$search}%")
                    ->orWhere('voter_contact', 'like', "%{$search}%")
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
        ];

        $listQuery = (clone $baseQuery)->with([
            'finalist:id,category_id,name,photo',
            'finalist.category:id,event_id,name',
            'finalist.category.event:id,name',
            'approvedByAdmin:id,name',
        ]);

        if (in_array($status, ['waiting_approval', 'pending', 'confirmed', 'rejected'], true)) {
            $listQuery->where('status', $status)->latest();
        } else {
            $listQuery
                ->orderByRaw("CASE WHEN status = 'waiting_approval' THEN 0 WHEN status = 'pending' THEN 1 WHEN status = 'rejected' THEN 2 ELSE 3 END")
                ->orderByDesc('created_at');
        }

        $perPage = min(50, max(1, $request->integer('per_page', 20)));
        $paginated = $listQuery->paginate($perPage);

        $rows = collect($paginated->items())->map(fn (Vote $v) => $this->formatPaymentRow($request, $v))->values();

        return response()->json([
            'data' => $rows,
            'meta' => [
                'current_page' => $paginated->currentPage(),
                'last_page' => $paginated->lastPage(),
                'total' => $paginated->total(),
            ],
            'counts' => $counts,
            'filters' => [
                'events' => Event::select('id', 'name')->orderBy('name')->get(),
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

        return response()->json([
            'message' => "Pembayaran {$approvedVote->reference_id} disetujui! +{$approvedVote->vote_amount} suara telah ditambahkan ke {$approvedVote->finalist?->name}.",
            'data' => $this->formatPaymentRow($request, $approvedVote),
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

    // ─── Payment Settings (QRIS Upload & Bank Accounts CRUD) ─────────────────────

    public function settings(Request $request): JsonResponse
    {
        $setting = PaymentSetting::current();
        $banks = BankAccount::query()->ordered()->get();

        return response()->json([
            'qris' => [
                'enabled' => (bool) $setting->qris_enabled,
                'image_path' => $setting->qris_image,
                'image_url' => $this->resolvePublicUrl($request, $setting->qris_image),
                'merchant_name' => $setting->qris_merchant_name ?? '',
                'nmid' => $setting->qris_nmid ?? '',
                'payment_instructions' => $setting->payment_instructions ?? '',
            ],
            'bank_accounts' => $banks,
        ]);
    }

    public function updateQris(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'qris_image' => ['nullable', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
            'qris_enabled' => ['nullable'],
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

        if ($wantsEnabled && !$imagePath) {
            return response()->json([
                'message' => 'Silakan unggah gambar QRIS terlebih dahulu sebelum mengaktifkan pembayaran QRIS.',
                'errors' => ['qris_image' => ['Gambar QRIS wajib diunggah terlebih dahulu.']],
            ], 422);
        }

        $setting->update([
            'qris_enabled' => $wantsEnabled,
            'qris_image' => $imagePath,
            'qris_merchant_name' => array_key_exists('qris_merchant_name', $validated) ? ($validated['qris_merchant_name'] ?: null) : $setting->qris_merchant_name,
            'qris_nmid' => array_key_exists('qris_nmid', $validated) ? ($validated['qris_nmid'] ?: null) : $setting->qris_nmid,
            'payment_instructions' => array_key_exists('payment_instructions', $validated) ? ($validated['payment_instructions'] ?: null) : $setting->payment_instructions,
        ]);

        $fresh = $setting->fresh();

        return response()->json([
            'message' => 'Pengaturan QRIS berhasil disimpan.',
            'qris' => [
                'enabled' => (bool) $fresh->qris_enabled,
                'image_path' => $fresh->qris_image,
                'image_url' => $this->resolvePublicUrl($request, $fresh->qris_image),
                'merchant_name' => $fresh->qris_merchant_name ?? '',
                'nmid' => $fresh->qris_nmid ?? '',
                'payment_instructions' => $fresh->payment_instructions ?? '',
            ],
        ]);
    }

    public function deleteQrisImage(Request $request): JsonResponse
    {
        $setting = PaymentSetting::current();

        if ($setting->qris_image && Storage::disk('public')->exists($setting->qris_image)) {
            Storage::disk('public')->delete($setting->qris_image);
        }

        $setting->update([
            'qris_image' => null,
            'qris_enabled' => false,
        ]);

        return response()->json([
            'message' => 'Gambar QRIS berhasil dihapus dan metode QRIS dinonaktifkan.',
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
