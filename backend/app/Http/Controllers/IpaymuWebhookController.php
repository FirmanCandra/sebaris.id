<?php

namespace App\Http\Controllers;

use App\Models\Vote;
use App\Services\IpaymuCheckoutService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class IpaymuWebhookController extends Controller
{
    public function handle(Request $request): JsonResponse
    {
        $payload = $request->all();
        if (empty($payload)) {
            $decoded = json_decode($request->getContent(), true);
            if (is_array($decoded)) {
                $payload = $decoded;
            }
        }

        $trxId = trim((string) ($payload['trx_id'] ?? $payload['TransactionId'] ?? ''));
        $sid = trim((string) ($payload['sid'] ?? $payload['SessionID'] ?? $payload['SessionId'] ?? ''));
        $referenceId = trim((string) ($payload['reference_id'] ?? $payload['ReferenceId'] ?? ''));

        $vote = null;
        if ($referenceId !== '') {
            $vote = Vote::query()->where('reference_id', $referenceId)->first();
        }
        if (!$vote && $sid !== '') {
            $vote = Vote::query()->where('ipaymu_session_id', $sid)->first();
        }
        if (!$vote && $trxId !== '') {
            $vote = Vote::query()->where('ipaymu_transaction_id', $trxId)->first();
        }

        if (!$vote) {
            Log::warning('iPaymu webhook order not found', [
                'reference_id' => $referenceId,
                'sid' => $sid,
                'trx_id' => $trxId,
            ]);

            return response()->json([
                'status' => 'OK',
                'message' => 'Order not found',
            ], 200);
        }

        $updates = [];
        if ($trxId !== '' && $vote->ipaymu_transaction_id !== $trxId) {
            $updates['ipaymu_transaction_id'] = $trxId;
        }
        if ($sid !== '' && empty($vote->ipaymu_session_id)) {
            $updates['ipaymu_session_id'] = $sid;
        }
        if (!empty($updates)) {
            $vote->update($updates);
        }

        // Authoritatively verify transaction status directly against iPaymu /api/v2/transaction API
        IpaymuCheckoutService::syncSingleVoteStatus($vote, $trxId !== '' ? $trxId : null);

        return response()->json([
            'status' => 'OK',
            'reference_id' => $vote->reference_id,
        ], 200);
    }
}
