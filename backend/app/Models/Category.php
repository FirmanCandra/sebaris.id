<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasManyThrough;

class Category extends Model
{
    use HasFactory;

    protected $fillable = [
        'event_id',
        'tier',
        'sort_order',
        'name',
        'slug',
        'thumbnail',
        'description',
        'organizer',
        'start_date',
        'start_time',
        'end_date',
        'end_time',
        'status',
        'price_per_vote',
        'vote_packages',
        'allow_free_vote',
        'freeze_leaderboard',
        'theme_color',
    ];

    protected static function booted(): void
    {
        static::saving(function (Category $category) {
            if (empty($category->slug) && !empty($category->name)) {
                $base = \Illuminate\Support\Str::slug($category->name);
                $slug = $base;
                $counter = 1;
                while (static::where('slug', $slug)->where('id', '!=', $category->id ?? 0)->exists()) {
                    $slug = "{$base}-{$counter}";
                    $counter++;
                }
                $category->slug = $slug;
            }
        });
    }

    protected function casts(): array
    {
        return [
            'start_date'         => 'date',
            'end_date'           => 'date',
            'price_per_vote'     => 'integer',
            'sort_order'         => 'integer',
            'allow_free_vote'    => 'boolean',
            'freeze_leaderboard' => 'boolean',
            'vote_packages'      => 'array',
        ];
    }

    public function scopeOrdered($query)
    {
        return $query->orderByRaw("CASE 
            WHEN tier = 'premier' THEN 1 
            WHEN tier = 'sekunder' THEN 2 
            WHEN tier = 'tersier' THEN 3 
            ELSE 4 END")
            ->orderBy('sort_order', 'asc')
            ->orderBy('id', 'asc');
    }

    public function event(): BelongsTo
    {
        return $this->belongsTo(Event::class);
    }

    public function finalists(): HasMany
    {
        return $this->hasMany(Finalist::class);
    }

    public function votes(): HasManyThrough
    {
        return $this->hasManyThrough(Vote::class, Finalist::class);
    }

    /**
     * Resolve effective voting start/end timestamps (WIB / Asia/Jakarta) and current phase.
     */
    public function resolveSchedule(): array
    {
        $tz = 'Asia/Jakarta';
        $this->loadMissing('event');

        $startDate = $this->start_date ?? $this->event?->start_date;
        $endDate = $this->end_date ?? $this->event?->end_date;

        $rawStartTime = $this->start_date
            ? ($this->start_time ?: '00:00')
            : ($this->event?->start_time ?: '00:00');
        $rawEndTime = $this->end_date
            ? ($this->end_time ?: '23:59')
            : ($this->event?->end_time ?: '23:59');

        $startTime = substr(trim((string) $rawStartTime), 0, 5) ?: '00:00';
        $endTime = substr(trim((string) $rawEndTime), 0, 5) ?: '23:59';

        $startsAt = $startDate
            ? \Carbon\Carbon::createFromFormat('Y-m-d H:i:s', $startDate->toDateString() . ' ' . $startTime . ':00', $tz)
            : null;
        $endsAt = $endDate
            ? \Carbon\Carbon::createFromFormat('Y-m-d H:i:s', $endDate->toDateString() . ' ' . $endTime . ':59', $tz)
            : null;

        $now = now($tz);
        $isCatInactive = ($this->status ?? 'active') !== 'active';
        $isEventInactive = $this->event && ($this->event->status ?? 'active') !== 'active';

        if ($isCatInactive || $isEventInactive) {
            $phase = 'inactive';
        } elseif ($startsAt && $now->lt($startsAt)) {
            $phase = 'upcoming';
        } elseif ($endsAt && $now->gt($endsAt)) {
            $phase = 'ended';
        } else {
            $phase = 'open';
        }

        return [
            'start_date' => $startDate?->toDateString(),
            'start_time' => $startTime,
            'end_date' => $endDate?->toDateString(),
            'end_time' => $endTime,
            'starts_at' => $startsAt,
            'ends_at' => $endsAt,
            'phase' => $phase,
        ];
    }
}
