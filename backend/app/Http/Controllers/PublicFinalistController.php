<?php

namespace App\Http\Controllers;

use App\Http\Resources\FinalistResource;
use App\Models\Category;
use App\Services\DokuCheckoutService;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Cache;

class PublicFinalistController extends Controller
{
    protected function resolveCategory(string $idOrSlug): Category
    {
        return Category::query()
            ->where(function ($query) use ($idOrSlug) {
                if (is_numeric($idOrSlug)) {
                    $query->where('id', (int) $idOrSlug);
                } else {
                    $query->where('slug', $idOrSlug);
                }
            })
            ->firstOrFail();
    }

    public function index(string $category): AnonymousResourceCollection
    {
        $cat = $this->resolveCategory($category);

        // Throttled background check (max once per 8s) for pending DOKU votes in this category
        DokuCheckoutService::syncRecentPendingVotes($cat->id, 4);

        $finalists = Cache::remember("public.finalists.{$cat->id}", 15, function () use ($cat) {
            return $cat->finalists()->orderByDesc('vote_count')->orderBy('name')->get();
        });

        return FinalistResource::collection($finalists);
    }

    public function leaderboard(string $category): AnonymousResourceCollection
    {
        return $this->index($category);
    }
}
