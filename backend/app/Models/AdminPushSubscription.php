<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class AdminPushSubscription extends Model
{
    protected $fillable = [
        'admin_id',
        'endpoint',
        'p256dh',
        'auth',
        'content_encoding',
        'device_label',
        'user_agent',
        'last_notified_at',
    ];

    protected function casts(): array
    {
        return [
            'last_notified_at' => 'datetime',
        ];
    }

    public function admin(): BelongsTo
    {
        return $this->belongsTo(Admin::class);
    }
}
