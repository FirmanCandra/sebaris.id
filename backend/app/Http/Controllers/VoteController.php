<?php

namespace App\Http\Controllers;

use App\Http\Requests\CreateVoteRequest;
use App\Http\Resources\VoteResource;
use App\Mail\VoteConfirmationMail;
use App\Models\BankAccount;
use App\Models\Category;
use App\Models\Finalist;
use App\Models\PaymentSetting;
use App\Models\Vote;
use App\Services\DokuCheckoutService;
use App\Services\FonnteService;
use App\Services\ImageOptimizer;
use App\Services\IpaymuCheckoutService;
use App\Services\QrisDynamicService;
use App\Services\WebPushService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class VoteController extends Controller
{
    private function resolvePublicStorageUrl(Request $request, ?string $path): ?string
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

    private function buildPublicPaymentMethodsPayload(Request $request, ?int $forAmount = null): array
    {
        $setting = PaymentSetting::current();
        $banks = BankAccount::query()->active()->ordered()->get()->map(fn (BankAccount $bank) => [
            'id' => $bank->id,
            'bank_name' => $bank->bank_name,
            'account_number' => $bank->account_number,
            'account_name' => $bank->account_name,
        ])->values();

        $hasDynamicQris = (bool) (
            $setting->qris_enabled &&
            ($setting->qris_use_dynamic ?? true) &&
            !empty($setting->qris_static_payload) &&
            QrisDynamicService::validate($setting->qris_static_payload)
        );
        $hasStaticImage = (bool) ($setting->qris_enabled && !empty($setting->qris_image));
        $qrisReady = $hasDynamicQris || $hasStaticImage;

        $dynamicPayload = null;
        if ($hasDynamicQris && $forAmount !== null && $forAmount > 0) {
            try {
                $dynamicPayload = QrisDynamicService::generateDynamic($setting->qris_static_payload, $forAmount);
            } catch (\Throwable) {
                $dynamicPayload = null;
            }
        }

        $meta = ($hasDynamicQris && (!$setting->qris_merchant_name || !$setting->qris_nmid))
            ? QrisDynamicService::extractMetadata($setting->qris_static_payload)
            : ['merchant_name' => null, 'nmid' => null];

        $dokuCreds = DokuCheckoutService::resolveCredentials();
        $dokuEnabled = $dokuCreds['enabled'] && $dokuCreds['client_id'] !== '' && $dokuCreds['secret_key'] !== '';

        $ipaymuCreds = IpaymuCheckoutService::resolveCredentials();
        $ipaymuEnabled = $ipaymuCreds['enabled'] && $ipaymuCreds['va'] !== '' && $ipaymuCreds['api_key'] !== '';

        return [
            'ipaymu' => [
                'enabled' => $ipaymuEnabled,
                'is_production' => $ipaymuCreds['is_production'],
            ],
            'doku' => [
                'enabled' => $dokuEnabled,
                'is_production' => $dokuCreds['is_production'],
            ],
            'qris' => [
                'enabled' => $qrisReady,
                'is_dynamic' => $hasDynamicQris,
                'dynamic_payload' => $dynamicPayload,
                'image_url' => $hasStaticImage ? $this->resolvePublicStorageUrl($request, $setting->qris_image) : null,
                'merchant_name' => $setting->qris_merchant_name ?: ($meta['merchant_name'] ?? 'Sebaris.id Official'),
                'nmid' => $setting->qris_nmid ?: ($meta['nmid'] ?? null),
            ],
            'banks' => $banks,
            'payment_instructions' => $setting->payment_instructions,
            'has_payment_methods' => $ipaymuEnabled || $dokuEnabled || $qrisReady || $banks->isNotEmpty(),
        ];
    }

    public function paymentMethods(Request $request): JsonResponse
    {
        $amount = $request->integer('amount');
        return response()->json(
            $this->buildPublicPaymentMethodsPayload($request, $amount > 0 ? $amount : null)
        );
    }

    public function store(CreateVoteRequest $request): JsonResponse
    {
        $type = $request->string('type')->toString();

        $result = DB::transaction(function () use ($request, $type) {
            $requestedFinalist = Finalist::query()
                ->with('category')
                ->findOrFail($request->integer('finalist_id'));

            $category = Category::query()
                ->lockForUpdate()
                ->findOrFail($requestedFinalist->category_id);

            $finalist = Finalist::query()
                ->lockForUpdate()
                ->findOrFail($requestedFinalist->id);

            $schedule = $category->resolveSchedule();

            if ($schedule['phase'] === 'inactive') {
                throw ValidationException::withMessages([
                    'finalist_id' => 'Sesi voting untuk kategori ini sedang tidak aktif.',
                ]);
            }

            if ($schedule['phase'] === 'upcoming' && $schedule['starts_at']) {
                throw ValidationException::withMessages([
                    'finalist_id' => 'Voting belum dibuka. Voting akan dimulai pada ' . $schedule['starts_at']->format('d/m/Y H:i') . ' WIB.',
                ]);
            }

            if ($schedule['phase'] === 'ended' && $schedule['ends_at']) {
                throw ValidationException::withMessages([
                    'finalist_id' => 'Batas waktu voting untuk kategori ini telah resmi berakhir pada ' . $schedule['ends_at']->format('d/m/Y H:i') . ' WIB.',
                ]);
            }

            $user = auth('sanctum')->user();
            $contact = $request->string('voter_contact')->trim()->lower()->toString();
            $voterWhatsapp = $request->string('voter_whatsapp')->trim()->toString() ?: null;
            $voterName = $request->string('voter_name')->trim()->toString();
            $message = $request->string('message')->trim()->toString() ?: null;
            $isAnonymous = $request->boolean('is_anonymous');

            if ($type === 'free') {
                if (!($category->allow_free_vote ?? true)) {
                    throw ValidationException::withMessages([
                        'type' => 'Voting gratis tidak tersedia untuk ajang ini. Silakan pilih paket berbayar.',
                    ]);
                }

                if ($user) {
                    $alreadyVotedUser = Vote::query()
                        ->where('user_id', $user->id)
                        ->where('type', 'free')
                        ->where('status', 'confirmed')
                        ->whereHas('finalist', fn ($q) => $q->where('category_id', $category->id))
                        ->exists();

                    if ($alreadyVotedUser) {
                        throw ValidationException::withMessages([
                            'voter_contact' => 'Akun Google ini sudah pernah menggunakan vote gratis di kategori ini.',
                        ]);
                    }
                }

                $alreadyVotedContact = Vote::query()
                    ->where('voter_contact', $contact)
                    ->where('type', 'free')
                    ->where('status', 'confirmed')
                    ->whereHas('finalist', fn ($q) => $q->where('category_id', $category->id))
                    ->exists();

                if ($alreadyVotedContact) {
                    throw ValidationException::withMessages([
                        'voter_contact' => 'Kontak ini sudah pernah memakai vote gratis di kategori ini.',
                    ]);
                }

                $referenceId = 'SVT-FREE-' . strtoupper(Str::random(6));

                $vote = Vote::create([
                    'reference_id' => $referenceId,
                    'user_id' => $user?->id,
                    'finalist_id' => $finalist->id,
                    'voter_name' => $voterName,
                    'voter_contact' => $contact,
                    'voter_whatsapp' => $voterWhatsapp,
                    'message' => $message,
                    'is_anonymous' => $isAnonymous,
                    'vote_amount' => 1,
                    'total_price' => 0,
                    'type' => 'free',
                    'payment_method' => 'free',
                    'status' => 'confirmed',
                    'paid_at' => now(),
                ]);

                $finalist->increment('vote_count', 1);
                Cache::forget("public.finalists.{$category->id}");
                Cache::forget('public.categories.top_champions');

                $targetEmail = filter_var($contact, FILTER_VALIDATE_EMAIL) ? $contact : ($user?->email ?? null);
                if ($targetEmail && filter_var($targetEmail, FILTER_VALIDATE_EMAIL)) {
                    try {
                        Mail::to($targetEmail)->send(new VoteConfirmationMail($vote->load('finalist.category')));
                    } catch (\Throwable $mailErr) {
                        \Illuminate\Support\Facades\Log::warning("Gagal mengirim email konfirmasi vote gratis ke {$targetEmail}: " . $mailErr->getMessage());
                    }
                }

                FonnteService::sendVoteConfirmedNotification($vote->load('finalist.category'));

                return [
                    'vote' => $vote->load('finalist.category'),
                    'payment' => null,
                ];
            }

            // PAID VOTE FLOW (DOKU / Dynamic QRIS / Manual Bank Transfer)
            $voteAmount = max(1, $request->integer('vote_amount', 1));
            $pricePerVote = max(1, (int) ($category->price_per_vote ?: 1000));

            $pricingMode = $request->string('pricing_mode')->trim()->lower()->toString();
            $hasExplicitMode = $pricingMode !== '' || $request->has('is_custom_amount');

            if (!$hasExplicitMode) {
                throw ValidationException::withMessages([
                    'vote_amount' => 'Halaman browser Anda masih memuat versi lama. Mohon refresh (muat ulang) halaman ini terlebih dahulu agar perhitungan harga berjalan akurat.',
                ]);
            }

            $isCustomAmount = $pricingMode === 'custom'
                || ($pricingMode === '' && filter_var($request->input('is_custom_amount'), FILTER_VALIDATE_BOOLEAN));

            if ($isCustomAmount) {
                // MODE HARGA SATUAN (Form "Tentukan jumlah suara sendiri"):
                // Wajib murni jumlah_suara * harga_per_suara, TIDAK BOLEH mengikuti harga paket!
                $totalPrice = $voteAmount * $pricePerVote;
            } else {
                // MODE PAKET SUARA:
                // Wajib mengikuti harga paket yang diklik, TIDAK mengikuti harga satuan!
                $totalPrice = $voteAmount * $pricePerVote;
                if (is_array($category->vote_packages) && count($category->vote_packages) > 0) {
                    $pkgIndex = $request->filled('package_index') ? $request->integer('package_index') : null;
                    if (
                        $pkgIndex !== null &&
                        isset($category->vote_packages[$pkgIndex]['price'], $category->vote_packages[$pkgIndex]['amount']) &&
                        (int) $category->vote_packages[$pkgIndex]['amount'] === $voteAmount &&
                        (int) $category->vote_packages[$pkgIndex]['price'] > 0
                    ) {
                        $totalPrice = (int) $category->vote_packages[$pkgIndex]['price'];
                    } else {
                        foreach ($category->vote_packages as $pkg) {
                            if (isset($pkg['amount'], $pkg['price']) && (int) $pkg['amount'] === $voteAmount && (int) $pkg['price'] > 0) {
                                $totalPrice = (int) $pkg['price'];
                                break;
                            }
                        }
                    }
                }
            }

            $methodsPayload = $this->buildPublicPaymentMethodsPayload($request, $totalPrice);
            if (!$methodsPayload['has_payment_methods']) {
                throw ValidationException::withMessages([
                    'payment_method' => 'Metode pembayaran belum dikonfigurasi oleh admin. Silakan hubungi panitia.',
                ]);
            }

            $requestedMethod = $request->string('payment_method', '')->toString();
            $ipaymuReady = (bool) ($methodsPayload['ipaymu']['enabled'] ?? false);
            $dokuReady = (bool) ($methodsPayload['doku']['enabled'] ?? false);
            $qrisInfo = $methodsPayload['qris'];
            $qrisReady = $qrisInfo['enabled'];
            $activeBanks = BankAccount::query()->active()->ordered()->get();

            $selectedBank = null;
            $paymentMethod = $requestedMethod;
            $merchantLabel = $qrisInfo['merchant_name'] ?: 'QRIS Resmi';

            if ($paymentMethod === 'ipaymu' || ($paymentMethod === '' && $ipaymuReady)) {
                if (!$ipaymuReady) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Pembayaran iPaymu sedang tidak aktif. Silakan pilih metode lain.',
                    ]);
                }
                if ($totalPrice < 1000) {
                    $minVotes = max(1, (int) ceil(1000 / $pricePerVote));
                    throw ValidationException::withMessages([
                        'vote_amount' => "Minimal total pembayaran otomatis via iPaymu adalah Rp 1.000 (minimal {$minVotes} suara).",
                    ]);
                }
                $paymentMethod = 'ipaymu';
                $destinationLabel = 'iPaymu Payment Gateway';
            } elseif ($paymentMethod === 'doku' || ($paymentMethod === '' && $dokuReady)) {
                if (!$dokuReady) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Pembayaran DOKU sedang tidak aktif. Silakan pilih metode lain.',
                    ]);
                }
                $paymentMethod = 'doku';
                $destinationLabel = 'DOKU Payment Gateway';
            } elseif ($paymentMethod === 'qris') {
                if (!$qrisReady) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Pembayaran QRIS sedang tidak aktif. Silakan pilih metode Transfer Bank.',
                    ]);
                }
                $destinationLabel = ($qrisInfo['is_dynamic'] ? 'QRIS Dinamis' : 'QRIS') . " ({$merchantLabel})";
            } else {
                if ($paymentMethod !== 'bank_transfer' && $qrisReady && $activeBanks->isEmpty()) {
                    $paymentMethod = 'qris';
                    $destinationLabel = ($qrisInfo['is_dynamic'] ? 'QRIS Dinamis' : 'QRIS') . " ({$merchantLabel})";
                } else {
                    $paymentMethod = 'bank_transfer';
                    $bankId = $request->integer('bank_account_id');
                    $selectedBank = $bankId
                        ? $activeBanks->firstWhere('id', $bankId)
                        : $activeBanks->first();

                    if (!$selectedBank) {
                        throw ValidationException::withMessages([
                            'bank_account_id' => 'Rekening bank tujuan tidak ditemukan atau sedang nonaktif.',
                        ]);
                    }
                    $destinationLabel = "{$selectedBank->bank_name} - {$selectedBank->account_number} (a.n. {$selectedBank->account_name})";
                }
            }

            if (in_array($paymentMethod, ['qris', 'bank_transfer'], true) && !$request->hasFile('proof_image')) {
                throw ValidationException::withMessages([
                    'proof_image' => 'Bukti pembayaran wajib diunggah sebelum mengirim pesanan.',
                ]);
            }

            $referenceId = 'SVT-' . date('Ymd') . '-' . strtoupper(Str::random(6));
            $expiresAt = in_array($paymentMethod, ['doku', 'ipaymu'], true) ? now()->addMinutes(60) : now()->addHours(24);
            $dynamicPayload = $paymentMethod === 'qris' ? ($qrisInfo['dynamic_payload'] ?? null) : null;

            $proofPath = null;
            $proofUploadedAt = null;
            $senderName = null;
            $initialStatus = 'pending';

            if (in_array($paymentMethod, ['qris', 'bank_transfer'], true) && $request->hasFile('proof_image')) {
                $proofPath = ImageOptimizer::storeOptimized($request->file('proof_image'), 'payment_proofs', 1400, 82);
                $proofUploadedAt = now();
                $senderName = $request->string('sender_name')->trim()->toString() ?: null;
                $initialStatus = 'waiting_approval';
            }

            $vote = Vote::create([
                'reference_id' => $referenceId,
                'user_id' => $user?->id,
                'finalist_id' => $finalist->id,
                'voter_name' => $voterName,
                'voter_contact' => $contact,
                'voter_whatsapp' => $voterWhatsapp,
                'message' => $message,
                'is_anonymous' => $isAnonymous,
                'vote_amount' => $voteAmount,
                'total_price' => $totalPrice,
                'type' => 'paid',
                'payment_method' => $paymentMethod,
                'bank_account_id' => $selectedBank?->id,
                'payment_destination_label' => $destinationLabel,
                'qris_dynamic_payload' => $dynamicPayload,
                'payment_proof' => $proofPath,
                'payment_proof_uploaded_at' => $proofUploadedAt,
                'sender_name' => $senderName,
                'doku_invoice_number' => $paymentMethod === 'doku' ? $referenceId : null,
                'status' => $initialStatus,
                'paid_at' => null,
                'expires_at' => $expiresAt,
            ]);

            $dokuSession = null;
            $ipaymuSession = null;
            if ($paymentMethod === 'ipaymu') {
                $host = rtrim($request->getSchemeAndHttpHost(), '/');
                $receiptUrl = "{$host}/bukti/{$referenceId}";
                $cancelUrl = $category->slug ? "{$host}/vote/{$category->slug}" : $receiptUrl;
                $notifyUrl = "{$host}/api/payments/ipaymu/notification";

                try {
                    $ipaymuSession = IpaymuCheckoutService::createCheckoutSession($vote, $receiptUrl, $cancelUrl, $notifyUrl);
                    $vote->update([
                        'ipaymu_payment_url' => $ipaymuSession['payment_url'],
                        'ipaymu_session_id' => $ipaymuSession['session_id'] ?: null,
                    ]);
                } catch (\Throwable $ipErr) {
                    throw ValidationException::withMessages([
                        'payment_method' => $ipErr->getMessage(),
                    ]);
                }
            } elseif ($paymentMethod === 'doku') {
                $host = rtrim($request->getSchemeAndHttpHost(), '/');
                $receiptUrl = "{$host}/bukti/{$referenceId}";
                $cancelUrl = $category->slug ? "{$host}/vote/{$category->slug}" : $receiptUrl;

                try {
                    $dokuSession = DokuCheckoutService::createCheckoutSession($vote, $receiptUrl, $cancelUrl);
                    $vote->update([
                        'doku_payment_url' => $dokuSession['payment_url'],
                    ]);
                } catch (\Throwable $dokuErr) {
                    throw ValidationException::withMessages([
                        'payment_method' => $dokuErr->getMessage(),
                    ]);
                }
            }

            return [
                'vote' => $vote->load('finalist.category'),
                'payment' => [
                    'reference_id' => $referenceId,
                    'receipt_url' => rtrim($request->getSchemeAndHttpHost(), '/') . '/bukti/' . $referenceId,
                    'total_price' => $totalPrice,
                    'vote_amount' => $voteAmount,
                    'payment_method' => $paymentMethod,
                    'payment_url' => $ipaymuSession['payment_url'] ?? $dokuSession['payment_url'] ?? null,
                    'payment_proof_url' => $this->resolvePublicStorageUrl($request, $proofPath),
                    'is_waiting_approval' => $initialStatus === 'waiting_approval',
                    'bank' => $selectedBank ? [
                        'id' => $selectedBank->id,
                        'bank_name' => $selectedBank->bank_name,
                        'account_number' => $selectedBank->account_number,
                        'account_name' => $selectedBank->account_name,
                    ] : null,
                    'qris' => $qrisInfo,
                    'available_methods' => $methodsPayload,
                    'expires_at' => $expiresAt->toISOString(),
                ],
            ];
        });

        if ($type === 'free') {
            WebPushService::notifyAdminsForVote($result['vote'], 'free_confirmed');
        } elseif (($result['vote']->status ?? null) === 'waiting_approval') {
            WebPushService::notifyAdminsForVote($result['vote'], 'waiting_approval');
        }

        return response()->json([
            'message' => $type === 'free'
                ? 'Vote berhasil dicatat!'
                : 'Pesanan voting dibuat. Silakan scan QRIS Dinamis atau transfer bank lalu unggah bukti pembayaran.',
            'data' => new VoteResource($result['vote']),
            'payment' => $result['payment'],
        ], 201);
    }

    public function uploadProof(Request $request, string $referenceId): JsonResponse
    {
        $validated = $request->validate([
            'proof_image' => ['required', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
            'sender_name' => ['nullable', 'string', 'max:150'],
            'payment_method' => ['nullable', 'string', 'in:qris,bank_transfer'],
            'bank_account_id' => ['nullable', 'integer', 'exists:bank_accounts,id'],
        ], [
            'proof_image.required' => 'Mohon pilih foto atau tangkapan layar bukti pembayaran.',
            'proof_image.image' => 'Bukti pembayaran harus berupa file gambar (JPG, PNG, atau WEBP).',
            'proof_image.max' => 'Ukuran file bukti pembayaran maksimal 5 MB.',
        ]);

        $updatedVote = DB::transaction(function () use ($request, $validated, $referenceId) {
            $vote = Vote::query()
                ->with(['finalist.category'])
                ->where('reference_id', $referenceId)
                ->lockForUpdate()
                ->firstOrFail();

            if ($vote->type !== 'paid') {
                throw ValidationException::withMessages([
                    'proof_image' => 'Vote gratis tidak memerlukan bukti pembayaran.',
                ]);
            }

            if ($vote->status === 'confirmed') {
                throw ValidationException::withMessages([
                    'proof_image' => 'Pembayaran untuk pesanan ini sudah disetujui dan suara telah ditambahkan.',
                ]);
            }

            $paymentMethod = $validated['payment_method'] ?? $vote->payment_method;
            $bankAccountId = $vote->bank_account_id;
            $destinationLabel = $vote->payment_destination_label;
            $qrisDynamicPayload = $vote->qris_dynamic_payload;

            if ($paymentMethod === 'qris') {
                $methodsPayload = $this->buildPublicPaymentMethodsPayload($request, $vote->total_price);
                $qrisInfo = $methodsPayload['qris'];
                if (!$qrisInfo['enabled']) {
                    throw ValidationException::withMessages([
                        'payment_method' => 'Metode QRIS sedang tidak aktif.',
                    ]);
                }
                $bankAccountId = null;
                $merchantLabel = $qrisInfo['merchant_name'] ?: 'QRIS Resmi';
                $destinationLabel = ($qrisInfo['is_dynamic'] ? 'QRIS Dinamis' : 'QRIS') . " ({$merchantLabel})";
                if (!$qrisDynamicPayload && !empty($qrisInfo['dynamic_payload'])) {
                    $qrisDynamicPayload = $qrisInfo['dynamic_payload'];
                }
            } elseif ($paymentMethod === 'bank_transfer') {
                $reqBankId = $validated['bank_account_id'] ?? $vote->bank_account_id;
                $bank = $reqBankId
                    ? BankAccount::query()->where('is_active', true)->find($reqBankId)
                    : BankAccount::query()->active()->ordered()->first();

                if (!$bank) {
                    throw ValidationException::withMessages([
                        'bank_account_id' => 'Rekening bank tujuan tidak ditemukan atau sedang nonaktif.',
                    ]);
                }
                $bankAccountId = $bank->id;
                $destinationLabel = "{$bank->bank_name} - {$bank->account_number} (a.n. {$bank->account_name})";
            }

            $oldProof = $vote->payment_proof;
            $newProofPath = ImageOptimizer::storeOptimized($request->file('proof_image'), 'payment_proofs', 1400, 82);

            if ($oldProof && Storage::disk('public')->exists($oldProof)) {
                Storage::disk('public')->delete($oldProof);
            }

            $senderName = isset($validated['sender_name']) && trim($validated['sender_name']) !== ''
                ? trim($validated['sender_name'])
                : $vote->sender_name;

            $vote->update([
                'payment_method' => $paymentMethod,
                'bank_account_id' => $bankAccountId,
                'payment_destination_label' => $destinationLabel,
                'qris_dynamic_payload' => $qrisDynamicPayload,
                'payment_proof' => $newProofPath,
                'payment_proof_uploaded_at' => now(),
                'sender_name' => $senderName,
                'status' => 'waiting_approval',
                'rejection_reason' => null,
                'rejected_at' => null,
            ]);

            return $vote->fresh(['finalist.category']);
        });

        WebPushService::notifyAdminsForVote($updatedVote, 'waiting_approval');

        return response()->json([
            'message' => 'Bukti pembayaran berhasil diunggah! Pesanan sedang menunggu verifikasi admin.',
            'data' => new VoteResource($updatedVote),
            'payment_proof_url' => $this->resolvePublicStorageUrl($request, $updatedVote->payment_proof),
            'receipt_url' => rtrim($request->getSchemeAndHttpHost(), '/') . '/bukti/' . $updatedVote->reference_id,
            'is_waiting_approval' => true,
        ]);
    }

    public function checkStatus(Request $request, string $referenceId): JsonResponse
    {
        $vote = Vote::query()
            ->with(['finalist.category', 'bankAccount'])
            ->where('reference_id', $referenceId)
            ->firstOrFail();

        // Fallback status sync for DOKU / iPaymu orders if user returns before webhook arrives
        if ($vote->type === 'paid' && $vote->payment_method === 'doku' && $vote->status === 'pending' && DokuCheckoutService::isConfigured()) {
            $synced = DokuCheckoutService::syncSingleVoteStatus($vote->reference_id);
            if ($synced) {
                $vote = $synced->load(['finalist.category', 'bankAccount']);
            }
        } elseif ($vote->type === 'paid' && $vote->payment_method === 'ipaymu' && $vote->status === 'pending') {
            $trxIdHint = $request->string('trx_id')->trim()->toString() ?: null;
            $sidHint = $request->string('sid')->trim()->toString() ?: null;
            if ($sidHint && empty($vote->ipaymu_session_id)) {
                $vote->update(['ipaymu_session_id' => $sidHint]);
            }
            $synced = IpaymuCheckoutService::syncSingleVoteStatus($vote, $trxIdHint);
            if ($synced) {
                $vote = $synced->load(['finalist.category', 'bankAccount']);
            }
        }

        $needsPaymentAction = $vote->type === 'paid' && in_array($vote->status, ['pending', 'rejected', 'waiting_approval'], true);
        $methodsPayload = $needsPaymentAction
            ? $this->buildPublicPaymentMethodsPayload($request, $vote->total_price)
            : null;

        // If the vote previously saved its own dynamic payload, preserve it in payment_methods.qris
        if ($methodsPayload && $vote->qris_dynamic_payload && empty($methodsPayload['qris']['dynamic_payload'])) {
            $methodsPayload['qris']['dynamic_payload'] = $vote->qris_dynamic_payload;
            $methodsPayload['qris']['is_dynamic'] = true;
            $methodsPayload['qris']['enabled'] = true;
        }

        return response()->json([
            'data' => new VoteResource($vote),
            'is_confirmed' => $vote->status === 'confirmed',
            'is_waiting_approval' => $vote->status === 'waiting_approval',
            'is_rejected' => $vote->status === 'rejected',
            'payment_proof_url' => $this->resolvePublicStorageUrl($request, $vote->payment_proof),
            'receipt_url' => rtrim($request->getSchemeAndHttpHost(), '/') . '/bukti/' . $vote->reference_id,
            'payment_methods' => $methodsPayload,
            'bank' => $vote->bankAccount ? [
                'id' => $vote->bankAccount->id,
                'bank_name' => $vote->bankAccount->bank_name,
                'account_number' => $vote->bankAccount->account_number,
                'account_name' => $vote->bankAccount->account_name,
            ] : null,
        ]);
    }

    public function checkVotes(Request $request): JsonResponse
    {
        $queryStr = $request->string('query')->trim()->toString();
        if ($queryStr === '') {
            return response()->json(['data' => []]);
        }

        $digitsOnly = preg_replace('/[^0-9]/', '', $queryStr);
        $altPhone = null;
        if (str_starts_with($digitsOnly, '08')) {
            $altPhone = '62' . substr($digitsOnly, 1);
        } elseif (str_starts_with($digitsOnly, '628')) {
            $altPhone = '0' . substr($digitsOnly, 2);
        }

        $votes = Vote::query()
            ->with(['finalist.category'])
            ->where(function ($q) use ($queryStr, $digitsOnly, $altPhone) {
                $q->where('reference_id', $queryStr)
                    ->orWhere('voter_contact', 'like', "%{$queryStr}%")
                    ->orWhere('voter_whatsapp', 'like', "%{$queryStr}%")
                    ->orWhere('voter_name', 'like', "%{$queryStr}%");

                if ($digitsOnly !== '' && strlen($digitsOnly) >= 6) {
                    $q->orWhere('voter_whatsapp', 'like', "%{$digitsOnly}%")
                        ->orWhere('voter_contact', 'like', "%{$digitsOnly}%");
                }
                if ($altPhone) {
                    $q->orWhere('voter_whatsapp', 'like', "%{$altPhone}%")
                        ->orWhere('voter_contact', 'like', "%{$altPhone}%");
                }
            })
            ->latest()
            ->take(15)
            ->get();

        // Sync any pending DOKU / iPaymu votes matched by user's query so Cek Status Suara is always real-time
        $dokuReady = DokuCheckoutService::isConfigured();
        $ipaymuReady = IpaymuCheckoutService::isConfigured();
        if ($dokuReady || $ipaymuReady) {
            foreach ($votes as $idx => $v) {
                if ($v->type !== 'paid' || $v->status !== 'pending' || !$v->reference_id) {
                    continue;
                }
                if ($v->payment_method === 'doku' && $dokuReady) {
                    $synced = DokuCheckoutService::syncSingleVoteStatus($v->reference_id);
                    if ($synced) {
                        $votes[$idx] = $synced->load('finalist.category');
                    }
                } elseif ($v->payment_method === 'ipaymu' && $ipaymuReady) {
                    $synced = IpaymuCheckoutService::syncSingleVoteStatus($v);
                    if ($synced) {
                        $votes[$idx] = $synced->load('finalist.category');
                    }
                }
            }
        }

        return response()->json([
            'data' => VoteResource::collection($votes),
        ]);
    }

    // ─── Export kategori ke multi-sheet XLSX ─────────────────────────────────────
    private const CAT_CLR_BG     = '1A2E0A';
    private const CAT_CLR_BRAND  = '70B325';
    private const CAT_CLR_DARK   = '4A7A18';
    private const CAT_CLR_ROW    = 'F6FDEF';
    private const CAT_CLR_BORDER = 'C7E6A8';
    private const CAT_CLR_MINT   = 'F0FDF4';
    private const CAT_CLR_AMBER  = 'FEF9EE';

    private function catApplyHeader($sheet, string $range, string $bg, string $fg, int $size = 10): void
    {
        $sheet->getStyle($range)->applyFromArray([
            'font'      => ['bold' => true, 'size' => $size, 'color' => ['rgb' => $fg]],
            'fill'      => ['fillType' => \PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID, 'startColor' => ['rgb' => $bg]],
            'alignment' => ['horizontal' => \PhpOffice\PhpSpreadsheet\Style\Alignment::HORIZONTAL_CENTER, 'vertical' => \PhpOffice\PhpSpreadsheet\Style\Alignment::VERTICAL_CENTER, 'wrapText' => true],
            'borders'   => ['allBorders' => ['borderStyle' => \PhpOffice\PhpSpreadsheet\Style\Border::BORDER_THIN, 'color' => ['rgb' => self::CAT_CLR_BORDER]]],
        ]);
    }

    private function catApplyBorder($sheet, int $row, int $cols): void
    {
        $lastCol = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex($cols);
        $sheet->getStyle("A{$row}:{$lastCol}{$row}")->applyFromArray([
            'borders' => ['allBorders' => ['borderStyle' => \PhpOffice\PhpSpreadsheet\Style\Border::BORDER_THIN, 'color' => ['rgb' => self::CAT_CLR_BORDER]]],
        ]);
    }

    public function exportXlsx(int $categoryId): \Symfony\Component\HttpFoundation\StreamedResponse
    {
        $category  = Category::query()->with('finalists')->findOrFail($categoryId);
        $finalists = $category->finalists()->orderByDesc('vote_count')->get();
        $votes     = Vote::query()
            ->whereIn('finalist_id', $finalists->pluck('id'))
            ->where('status', 'confirmed')
            ->with('finalist')
            ->latest()
            ->get();

        $totalVotes       = (int) $votes->sum('vote_amount');
        $totalRevenue     = (int) $votes->where('type', 'paid')->sum('total_price');
        $paidVotes        = (int) $votes->where('type', 'paid')->sum('vote_amount');
        $freeVotes        = (int) $votes->where('type', 'free')->sum('vote_amount');
        $totalTx          = $votes->count();
        $paidTx           = $votes->where('type', 'paid')->count();
        $freeTx           = $votes->where('type', 'free')->count();

        $spreadsheet = new \PhpOffice\PhpSpreadsheet\Spreadsheet();
        $spreadsheet->getProperties()
            ->setCreator('Sebaris.id')
            ->setTitle('Laporan Kategori ' . $category->name)
            ->setSubject('Rekap E-Voting Kategori — Sebaris.id');

        // ── SHEET 1: Ringkasan Kategori ──────────────────────────────────────
        $s1 = $spreadsheet->getActiveSheet();
        $s1->setTitle('Ringkasan Kategori');
        $s1->getColumnDimension('A')->setWidth(36);
        $s1->getColumnDimension('B')->setWidth(32);

        $s1->mergeCells('A1:B1');
        $s1->setCellValue('A1', 'LAPORAN RESMI E-VOTING SEBARIS.ID');
        $this->catApplyHeader($s1, 'A1:B1', self::CAT_CLR_BG, 'FFFFFF', 13);
        $s1->getRowDimension(1)->setRowHeight(28);

        $s1->mergeCells('A2:B2');
        $s1->setCellValue('A2', $category->name);
        $this->catApplyHeader($s1, 'A2:B2', self::CAT_CLR_BRAND, 'FFFFFF', 12);
        $s1->getRowDimension(2)->setRowHeight(22);

        $infoRows = [
            ['Penyelenggara',            $category->organizer ?? '-'],
            ['Periode Voting',           ($category->start_date?->toDateString() ?? '-') . ' s/d ' . ($category->end_date?->toDateString() ?? '-')],
            ['Status Pembekuan (Freeze)', $category->freeze_leaderboard ? 'DIBEKUKAN' : 'TIDAK DIBEKUKAN'],
            ['Total Finalis',            $finalists->count() . ' Kandidat'],
            ['Tanggal Cetak',            now()->format('d/m/Y H:i:s') . ' WIB'],
        ];

        $r = 4;
        foreach ($infoRows as $i => [$label, $value]) {
            $bg = $i % 2 === 0 ? 'FFFFFF' : self::CAT_CLR_ROW;
            $s1->setCellValue("A{$r}", $label);
            $s1->setCellValue("B{$r}", $value);
            $s1->getStyle("A{$r}")->applyFromArray([
                'font'      => ['bold' => true, 'size' => 10, 'color' => ['rgb' => self::CAT_CLR_DARK]],
                'fill'      => ['fillType' => \PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID, 'startColor' => ['rgb' => $bg]],
                'borders'   => ['allBorders' => ['borderStyle' => \PhpOffice\PhpSpreadsheet\Style\Border::BORDER_THIN, 'color' => ['rgb' => self::CAT_CLR_BORDER]]],
            ]);
            $s1->getStyle("B{$r}")->applyFromArray([
                'font'  => ['size' => 10],
                'fill'  => ['fillType' => \PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID, 'startColor' => ['rgb' => $bg]],
                'borders' => ['allBorders' => ['borderStyle' => \PhpOffice\PhpSpreadsheet\Style\Border::BORDER_THIN, 'color' => ['rgb' => self::CAT_CLR_BORDER]]],
            ]);
            $r++;
        }

        $r++;
        $s1->mergeCells("A{$r}:B{$r}");
        $s1->setCellValue("A{$r}", 'RINGKASAN METRIK VOTING');
        $this->catApplyHeader($s1, "A{$r}:B{$r}", self::CAT_CLR_DARK, 'FFFFFF');
        $r++;

        $metricRows = [
            ['Total Suara Sah Masuk',      number_format($totalVotes, 0, ',', '.') . ' Suara'],
            ['Total Revenue / Pendapatan', 'Rp ' . number_format($totalRevenue, 0, ',', '.')],
            ['Total Transaksi Sukses',     number_format($totalTx, 0, ',', '.') . ' Transaksi'],
            ['Suara Berbayar',             number_format($paidVotes, 0, ',', '.') . ' Suara'],
            ['Suara Gratis (1×Vote)',      number_format($freeVotes, 0, ',', '.') . ' Suara'],
            ['Transaksi Berbayar',         number_format($paidTx, 0, ',', '.') . ' Transaksi'],
            ['Transaksi Gratis',           number_format($freeTx, 0, ',', '.') . ' Transaksi'],
        ];

        foreach ($metricRows as $i => [$label, $value]) {
            $bg = $i % 2 === 0 ? self::CAT_CLR_MINT : 'FFFFFF';
            $s1->setCellValue("A{$r}", $label);
            $s1->setCellValue("B{$r}", $value);
            $s1->getStyle("A{$r}:B{$r}")->applyFromArray([
                'font'    => ['size' => 10, 'bold' => ($i < 3)],
                'fill'    => ['fillType' => \PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID, 'startColor' => ['rgb' => $bg]],
                'borders' => ['allBorders' => ['borderStyle' => \PhpOffice\PhpSpreadsheet\Style\Border::BORDER_THIN, 'color' => ['rgb' => self::CAT_CLR_BORDER]]],
            ]);
            $r++;
        }

        // ── SHEET 2: Leaderboard Finalis ─────────────────────────────────────
        $s2 = $spreadsheet->createSheet();
        $s2->setTitle('Leaderboard Finalis');

        foreach ([5, 38, 14, 16, 48] as $i => $w) {
            $s2->getColumnDimensionByColumn($i + 1)->setWidth($w);
        }

        $s2->mergeCells('A1:E1');
        $s2->setCellValue('A1', 'REKAP PEROLEHAN SUARA — ' . strtoupper($category->name));
        $this->catApplyHeader($s2, 'A1:E1', self::CAT_CLR_BG, 'FFFFFF', 12);
        $s2->getRowDimension(1)->setRowHeight(24);

        $s2Headers = ['Rank', 'Nama Finalis', 'Total Suara', 'Porsi (%)', 'Biodata / Deskripsi'];
        $col = 1;
        foreach ($s2Headers as $h) {
            $s2->setCellValue([$col++, 2], $h);
        }
        $this->catApplyHeader($s2, 'A2:E2', self::CAT_CLR_BG, 'FFFFFF');
        $s2->getRowDimension(2)->setRowHeight(26);

        $catTotal = $finalists->sum('vote_count') ?: 1;
        $r2 = 3;
        foreach ($finalists as $fIdx => $finalist) {
            $pct = round(($finalist->vote_count / $catTotal) * 100, 2);

            $s2->setCellValue([1, $r2], $fIdx + 1);
            $s2->setCellValue([2, $r2], $finalist->name);
            $s2->setCellValue([3, $r2], $finalist->vote_count);
            $s2->setCellValue([4, $r2], $pct / 100);
            $s2->setCellValue([5, $r2], $finalist->description ?? '-');

            $s2->getStyle([3, $r2])->getNumberFormat()->setFormatCode('#,##0');
            $s2->getStyle([4, $r2])->getNumberFormat()->setFormatCode('0.00%');
            $s2->getStyle([5, $r2])->getAlignment()->setWrapText(true);

            if ($fIdx === 0) {
                $s2->getStyle("A{$r2}:E{$r2}")->applyFromArray([
                    'font' => ['bold' => true, 'color' => ['rgb' => '7A3F00']],
                    'fill' => ['fillType' => \PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID, 'startColor' => ['rgb' => 'FEF9C3']],
                ]);
            } elseif ($fIdx % 2 !== 0) {
                $s2->getStyle("A{$r2}:E{$r2}")->getFill()
                    ->setFillType(\PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID)
                    ->getStartColor()->setRGB(self::CAT_CLR_ROW);
            }

            $this->catApplyBorder($s2, $r2, 5);
            $s2->getStyle([1, $r2])->getAlignment()->setHorizontal(\PhpOffice\PhpSpreadsheet\Style\Alignment::HORIZONTAL_CENTER);

            $r2++;
        }
        $s2->freezePane('A3');

        // ── SHEET 3: Log Transaksi ────────────────────────────────────────────
        $s3 = $spreadsheet->createSheet();
        $s3->setTitle('Log Transaksi');

        foreach ([24, 20, 34, 28, 32, 12, 12, 20, 16, 14] as $i => $w) {
            $colLetter = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex($i + 1);
            $s3->getColumnDimension($colLetter)->setWidth($w);
        }

        $s3->mergeCells('A1:J1');
        $s3->setCellValue('A1', 'DETAIL AUDIT LOG TRANSAKSI & SUARA MASUK — ' . strtoupper($category->name));
        $this->catApplyHeader($s3, 'A1:J1', self::CAT_CLR_BG, 'FFFFFF', 12);
        $s3->getRowDimension(1)->setRowHeight(24);

        $s3Headers = [
            'ID Referensi', 'Waktu (WIB)', 'Finalis Dipilih',
            'Nama Pemilih', 'Kontak / WhatsApp', 'Tipe Vote',
            'Jml Suara', 'Metode Bayar', 'Total Bayar (Rp)', 'Status',
        ];
        $col = 1;
        foreach ($s3Headers as $h) {
            $s3->setCellValue([$col++, 2], $h);
        }
        $this->catApplyHeader($s3, 'A2:J2', self::CAT_CLR_BG, 'FFFFFF');
        $s3->getRowDimension(2)->setRowHeight(26);

        $r3 = 3;
        foreach ($votes as $i => $vote) {
            $isPaid = $vote->type !== 'free';
            $contactDisplay = $vote->voter_whatsapp && $vote->voter_whatsapp !== $vote->voter_contact
                ? "{$vote->voter_whatsapp} ({$vote->voter_contact})"
                : ($vote->voter_whatsapp ?: ($vote->voter_contact ?? '-'));

            $s3->setCellValue([1, $r3], $vote->reference_id ?? 'SVT-' . $vote->id);
            $s3->setCellValue([2, $r3], $vote->created_at?->format('d/m/Y H:i:s') ?? '-');
            $s3->setCellValue([3, $r3], $vote->finalist?->name ?? '-');
            $s3->setCellValue([4, $r3], $vote->voter_name ?? '-');
            $s3->setCellValue([5, $r3], $contactDisplay);
            $s3->setCellValue([6, $r3], $isPaid ? 'Berbayar' : 'Gratis (1×)');
            $s3->setCellValue([7, $r3], $vote->vote_amount);
            $s3->setCellValue([8, $r3], strtoupper($vote->payment_method ?? 'FREE'));
            $s3->setCellValue([9, $r3], $vote->total_price);
            $s3->setCellValue([10, $r3], strtoupper($vote->status ?? 'CONFIRMED'));

            $s3->getStyle([7, $r3])->getNumberFormat()->setFormatCode('#,##0');
            $s3->getStyle([9, $r3])->getNumberFormat()->setFormatCode('"Rp "#,##0');

            if ($i % 2 !== 0) {
                $s3->getStyle("A{$r3}:J{$r3}")->getFill()
                    ->setFillType(\PhpOffice\PhpSpreadsheet\Style\Fill::FILL_SOLID)
                    ->getStartColor()->setRGB($isPaid ? self::CAT_CLR_AMBER : self::CAT_CLR_MINT);
            }

            $this->catApplyBorder($s3, $r3, 10);

            $s3->getStyle([6, $r3])->getAlignment()->setHorizontal(\PhpOffice\PhpSpreadsheet\Style\Alignment::HORIZONTAL_CENTER);
            $s3->getStyle([7, $r3])->getAlignment()->setHorizontal(\PhpOffice\PhpSpreadsheet\Style\Alignment::HORIZONTAL_CENTER);
            $s3->getStyle([10, $r3])->getAlignment()->setHorizontal(\PhpOffice\PhpSpreadsheet\Style\Alignment::HORIZONTAL_CENTER);

            $r3++;
        }

        $lastRow3 = $r3 - 1;
        if ($lastRow3 >= 3) {
            $s3->setAutoFilter("A2:J{$lastRow3}");
        }
        $s3->freezePane('A3');

        $spreadsheet->setActiveSheetIndex(0);

        $filename = 'Laporan_Kategori_' . Str::slug($category->name) . '_' . date('Ymd_His') . '.xlsx';

        $headers = [
            'Content-Type'        => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="' . $filename . '"',
            'Cache-Control'       => 'max-age=0, no-cache, no-store',
            'Pragma'              => 'no-cache',
            'Expires'             => '0',
        ];

        $callback = function () use ($spreadsheet) {
            $writer = new \PhpOffice\PhpSpreadsheet\Writer\Xlsx($spreadsheet);
            $writer->setPreCalculateFormulas(true);
            $writer->save('php://output');
            $spreadsheet->disconnectWorksheets();
        };

        return response()->stream($callback, 200, $headers);
    }

    public function messages(Request $request, string $category): JsonResponse
    {
        $cat = Category::query()
            ->where(function ($query) use ($category) {
                if (is_numeric($category)) {
                    $query->where('id', (int) $category);
                } else {
                    $query->where('slug', $category);
                }
            })
            ->firstOrFail();

        $query = Vote::query()
            ->with('finalist:id,name,photo')
            ->whereHas('finalist', fn ($q) => $q->where('category_id', $cat->id))
            ->where('status', 'confirmed')
            ->whereNotNull('message')
            ->where('message', '!=', '')
            ->latest('paid_at');

        if ($request->filled('finalist_id')) {
            $query->where('finalist_id', $request->integer('finalist_id'));
        }

        $messages = $query->limit(50)->get()->map(function ($vote) {
            return [
                'id' => $vote->id,
                'voter_name' => $vote->is_anonymous ? 'Pendukung Anonim' : $vote->voter_name,
                'is_anonymous' => (bool) $vote->is_anonymous,
                'message' => $vote->message,
                'vote_amount' => $vote->vote_amount,
                'finalist_id' => $vote->finalist_id,
                'finalist_name' => $vote->finalist?->name,
                'created_at' => $vote->paid_at?->toISOString() ?? $vote->created_at->toISOString(),
                'time_ago' => $vote->paid_at?->diffForHumans() ?? $vote->created_at->diffForHumans(),
            ];
        });

        return response()->json([
            'data' => $messages,
            'count' => $messages->count(),
        ]);
    }

    public function recent(Request $request): JsonResponse
    {
        $categoryParam = trim($request->query('category', ''));
        if (empty($categoryParam)) {
            return response()->json(['data' => []]);
        }

        $targetCategory = Category::where(function ($q) use ($categoryParam) {
            if (is_numeric($categoryParam)) {
                $q->where('id', (int) $categoryParam);
            } else {
                $q->where('slug', $categoryParam);
            }
        })->first();

        if (!$targetCategory) {
            return response()->json(['data' => []]);
        }

        $votes = Vote::query()
            ->with(['finalist:id,name,photo,category_id', 'finalist.category:id,name,slug'])
            ->where('status', 'confirmed')
            ->whereHas('finalist', fn ($q) => $q->where('category_id', $targetCategory->id))
            ->latest('paid_at')
            ->limit(20)
            ->get();

        $items = $votes->map(function ($vote) {
            $name = 'Seseorang';
            if (!$vote->is_anonymous && !empty($vote->voter_name)) {
                $parts = explode(' ', trim($vote->voter_name));
                $name = $parts[0];
            }

            return [
                'id' => $vote->id,
                'voter_display' => $name,
                'vote_amount' => $vote->vote_amount ?? 1,
                'finalist_name' => $vote->finalist?->name ?? 'Kandidat',
                'finalist_photo' => $vote->finalist?->photo,
                'category_name' => $vote->finalist?->category?->name ?? 'Kategori Voting',
                'category_slug' => $vote->finalist?->category?->slug,
                'time_ago' => $vote->paid_at ? $vote->paid_at->diffForHumans() : ($vote->created_at ? $vote->created_at->diffForHumans() : 'baru saja'),
            ];
        })->values();

        return response()->json([
            'status' => 'success',
            'data' => $items,
        ]);
    }
}
