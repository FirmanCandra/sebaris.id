<?php

use App\Http\Controllers\Admin\AdminManagementController;
use App\Http\Controllers\Admin\AdminPushController;
use App\Http\Controllers\Admin\AuthController;
use App\Http\Controllers\Admin\BannerController;
use App\Http\Controllers\Admin\CategoryController;
use App\Http\Controllers\Admin\DashboardController;
use App\Http\Controllers\Admin\EventController;
use App\Http\Controllers\Admin\FinalistController;
use App\Http\Controllers\Admin\ParticipantController;
use App\Http\Controllers\Admin\PaymentController;
use App\Http\Controllers\Admin\VoteAdjustController;
use App\Http\Controllers\PublicBannerController;
use App\Http\Controllers\PublicCategoryController;
use App\Http\Controllers\PublicEventController;
use App\Http\Controllers\PublicFinalistController;
use App\Http\Controllers\UserAuthController;
use App\Http\Controllers\VoteController;
use App\Http\Controllers\DokuWebhookController;
use App\Http\Controllers\IpaymuWebhookController;
use App\Http\Controllers\EventRegistrationController;
use Illuminate\Support\Facades\Route;

Route::get('banners', [PublicBannerController::class, 'index']);

// Auto Deploy Helper (Run migrations, storage link, and cache clear directly from browser without SSH)
Route::get('deploy-migrate', function (\Illuminate\Http\Request $request) {
    if ($request->query('key') !== 'sebaris-deploy-2026') {
        return response()->json(['error' => 'Akses ditolak'], 403);
    }

    try {
        // 1. Ensure events and categories have required columns
        if (!\Illuminate\Support\Facades\Schema::hasColumn('events', 'thumbnail')) {
            try {
                \Illuminate\Support\Facades\Schema::table('events', function ($table) {
                    $table->string('thumbnail')->nullable()->after('name');
                });
            } catch (\Throwable) {
            }
        }

        if (!\Illuminate\Support\Facades\Schema::hasColumn('events', 'theme_color')) {
            try {
                \Illuminate\Support\Facades\Schema::table('events', function ($table) {
                    $table->string('theme_color', 50)->nullable()->after('status');
                });
            } catch (\Throwable) {
            }
        }

        if (!\Illuminate\Support\Facades\Schema::hasColumn('categories', 'theme_color')) {
            try {
                \Illuminate\Support\Facades\Schema::table('categories', function ($table) {
                    $table->string('theme_color', 50)->nullable()->after('thumbnail');
                });
            } catch (\Throwable) {
            }
        }

        // Backfill event thumbnails from categories if empty
        try {
            $categories = \Illuminate\Support\Facades\DB::table('categories')
                ->whereNotNull('thumbnail')
                ->whereNotNull('event_id')
                ->get();

            foreach ($categories as $cat) {
                \Illuminate\Support\Facades\DB::table('events')
                    ->where('id', $cat->event_id)
                    ->whereNull('thumbnail')
                    ->update(['thumbnail' => $cat->thumbnail]);
            }
        } catch (\Throwable) {
        }

        // Try pulling latest changes if git is available
        $gitPullOut = 'Skipped';
        try {
            if (function_exists('shell_exec')) {
                $gitPullOut = shell_exec('cd .. && git pull 2>&1') ?: 'Up to date';
            }
        } catch (\Throwable $gitErr) {
            $gitPullOut = 'Notice: ' . $gitErr->getMessage();
        }

        \Illuminate\Support\Facades\Artisan::call('migrate', ['--force' => true]);
        $migrateOut = \Illuminate\Support\Facades\Artisan::output();

        $storageLinkOut = 'Skipped';
        try {
            \Illuminate\Support\Facades\Artisan::call('storage:link');
            $storageLinkOut = \Illuminate\Support\Facades\Artisan::output();
        } catch (\Throwable $storageErr) {
            $storageLinkOut = 'Notice: ' . $storageErr->getMessage();
        }

        $seedOut = 'Skipped (gunakan &seed=1 jika ingin memuat dummy)';
        if ($request->query('seed') === '1') {
            \Illuminate\Support\Facades\Artisan::call('db:seed', [
                '--class' => 'DummyEventsAndBannersSeeder',
                '--force' => true,
            ]);
            $seedOut = \Illuminate\Support\Facades\Artisan::output();
        }

        \Illuminate\Support\Facades\Artisan::call('optimize:clear');
        $clearOut = \Illuminate\Support\Facades\Artisan::output();

        if (function_exists('opcache_reset')) {
            @opcache_reset();
        }

        return response()->json([
            'status' => 'success',
            'message' => 'Backend berhasil diperbarui, migrasi database dan clear cache sukses!',
            'git_pull_output' => $gitPullOut,
            'migrate_output' => $migrateOut,
            'storage_link_output' => $storageLinkOut,
            'seed_output' => $seedOut,
            'optimize_output' => $clearOut,
        ]);
    } catch (\Throwable $e) {
        return response()->json([
            'status' => 'error',
            'message' => $e->getMessage(),
        ], 500);
    }
});

Route::get('events', [PublicEventController::class, 'index']);
Route::get('categories', [PublicCategoryController::class, 'index']);
Route::get('top-champions', [PublicCategoryController::class, 'topChampions']);
Route::get('categories/{category}', [PublicCategoryController::class, 'show']);
Route::get('categories/{category}/finalists', [PublicFinalistController::class, 'index']);
Route::get('categories/{category}/leaderboard', [PublicFinalistController::class, 'leaderboard']);
Route::get('categories/{category}/messages', [VoteController::class, 'messages']);

// Voting endpoints (slug/id aliases)
Route::get('voting/{category}', [PublicCategoryController::class, 'show']);
Route::get('voting/{category}/finalists', [PublicFinalistController::class, 'index']);
Route::get('voting/{category}/leaderboard', [PublicFinalistController::class, 'leaderboard']);
Route::get('voting/{category}/messages', [VoteController::class, 'messages']);

// Votes, Payment Gateway (DOKU), Manual Payments (Bank Transfer & QRIS), Check, and Verification
Route::get('payment-methods', [VoteController::class, 'paymentMethods']);
Route::post('votes', [VoteController::class, 'store'])->middleware('throttle:30,1');
Route::post('votes/{referenceId}/upload-proof', [VoteController::class, 'uploadProof'])->middleware('throttle:20,1');
Route::get('votes/{referenceId}/status', [VoteController::class, 'checkStatus']);
Route::get('votes/check', [VoteController::class, 'checkVotes']);
Route::get('votes/recent', [VoteController::class, 'recent']);
Route::post('webhooks/doku', [DokuWebhookController::class, 'handle']);
Route::post('payments/doku/notification', [DokuWebhookController::class, 'handle']);
Route::post('webhooks/ipaymu', [IpaymuWebhookController::class, 'handle']);
Route::post('payments/ipaymu/notification', [IpaymuWebhookController::class, 'handle']);

// Event Registrations (Self-Service Organizer)
Route::post('event-registrations', [EventRegistrationController::class, 'store'])->middleware('throttle:15,1');
Route::get('event-registrations/search', [EventRegistrationController::class, 'search']);
Route::get('event-registrations/{registrationNumber}', [EventRegistrationController::class, 'show']);

// Unified Global Authentication (Email & Password, Registration, Google OAuth)
Route::prefix('auth')->group(function () {
    Route::post('login', [UserAuthController::class, 'login'])->middleware('throttle:10,1');
    Route::post('register', [UserAuthController::class, 'register'])->middleware('throttle:10,1');
    Route::post('google-login', [UserAuthController::class, 'googleLogin'])->middleware('throttle:10,1');
});

Route::middleware('auth:sanctum')->prefix('user')->group(function () {
    Route::get('me', [UserAuthController::class, 'me']);
    Route::get('votes', [UserAuthController::class, 'myVotes']);
    Route::get('event-registrations', [EventRegistrationController::class, 'userRegistrations']);
    Route::post('logout', [UserAuthController::class, 'logout']);
});

Route::prefix('admin')->group(function () {
    Route::post('login', [AuthController::class, 'login'])->middleware('throttle:5,1');
    Route::post('google-login', [AuthController::class, 'googleLogin'])->middleware('throttle:10,1');

    Route::middleware('auth:sanctum')->group(function () {
        Route::get('me', [AuthController::class, 'me']);
        Route::post('logout', [AuthController::class, 'logout']);
        Route::get('dashboard', [DashboardController::class, 'index']);
        Route::post('categories/{category}/freeze', [CategoryController::class, 'toggleFreeze']);
        Route::get('categories/{category}/export', [VoteController::class, 'exportXlsx']);
        Route::get('events/{event}/export', [EventController::class, 'exportXlsx']);
        Route::apiResource('events', EventController::class);
        Route::apiResource('categories', CategoryController::class);
        Route::apiResource('finalists', FinalistController::class);
        Route::apiResource('banners', BannerController::class);
        // Vote count adjustment
        Route::patch('finalists/{finalist}/adjust-votes', [VoteAdjustController::class, 'adjust']);
        // Multi-admin management
        Route::get('admins', [AdminManagementController::class, 'index']);
        Route::post('admins', [AdminManagementController::class, 'store']);
        Route::put('admins/{admin}', [AdminManagementController::class, 'update']);
        Route::delete('admins/{admin}', [AdminManagementController::class, 'destroy']);
        // Participants Management (Users, Voters, Comments)
        Route::get('participants', [ParticipantController::class, 'index']);
        Route::get('participants/{id}', [ParticipantController::class, 'show']);

        // Event Registrations (Organizer Proposals)
        Route::get('event-registrations', [EventRegistrationController::class, 'adminIndex']);
        Route::patch('event-registrations/{id}', [EventRegistrationController::class, 'adminUpdate']);
        Route::post('event-registrations/{id}/approve', [EventRegistrationController::class, 'adminApproveToEvent']);

        // Manual Payment Verification, Notifications & Payment Settings
        Route::get('notifications', [PaymentController::class, 'notifications']);
        Route::get('push/status', [AdminPushController::class, 'status']);
        Route::post('push/subscribe', [AdminPushController::class, 'subscribe']);
        Route::delete('push/unsubscribe', [AdminPushController::class, 'unsubscribe']);
        Route::post('push/test', [AdminPushController::class, 'sendTest']);
        Route::get('payments', [PaymentController::class, 'index']);
        Route::post('payments/sync-doku', [PaymentController::class, 'syncDoku']);
        Route::post('payments/{vote}/approve', [PaymentController::class, 'approve']);
        Route::post('payments/{vote}/adjust', [PaymentController::class, 'adjust']);
        Route::post('payments/{vote}/reject', [PaymentController::class, 'reject']);
        Route::post('payments/{vote}/send-wa', [PaymentController::class, 'resendWhatsapp']);
        Route::get('payment-settings', [PaymentController::class, 'settings']);
        Route::post('payment-settings/qris', [PaymentController::class, 'updateQris']);
        Route::delete('payment-settings/qris-image', [PaymentController::class, 'deleteQrisImage']);
        Route::post('payment-settings/integrations', [PaymentController::class, 'updateIntegrations']);
        Route::post('payment-settings/test-fonnte', [PaymentController::class, 'testFonnte']);
        Route::post('payment-settings/test-ipaymu', [PaymentController::class, 'testIpaymu']);
        Route::post('bank-accounts', [PaymentController::class, 'storeBankAccount']);
        Route::put('bank-accounts/{bankAccount}', [PaymentController::class, 'updateBankAccount']);
        Route::delete('bank-accounts/{bankAccount}', [PaymentController::class, 'destroyBankAccount']);
    });
});

