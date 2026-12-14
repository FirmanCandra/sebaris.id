<?php

namespace App\Http\Requests\Admin;

use Illuminate\Foundation\Http\FormRequest;

class CategoryRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        if ($this->has('vote_packages') && is_string($this->input('vote_packages'))) {
            $decoded = json_decode($this->input('vote_packages'), true);
            if (json_last_error() === JSON_ERROR_NONE && is_array($decoded)) {
                $this->merge(['vote_packages' => $decoded]);
            }
        }
    }

    public function rules(): array
    {
        $isUpdate = $this->isMethod('PUT') || $this->isMethod('PATCH');

        return [
            'name'                    => [$isUpdate ? 'sometimes' : 'required', 'required', 'string', 'max:255'],
            'thumbnail'               => ['nullable', 'image', 'max:2048'],
            'description'             => ['nullable', 'string'],
            'organizer'               => ['nullable', 'string', 'max:255'],
            'start_date'              => ['nullable', 'date'],
            'start_time'              => ['nullable', 'regex:/^([01][0-9]|2[0-3]):[0-5][0-9]$/'],
            'end_date'                => ['nullable', 'date'],
            'end_time'                => ['nullable', 'regex:/^([01][0-9]|2[0-3]):[0-5][0-9]$/'],
            'status'                  => ['nullable', 'in:active,inactive'],
            'price_per_vote'          => ['nullable', 'integer', 'min:100'],
            'vote_packages'           => ['nullable', 'array'],
            'vote_packages.*.amount'  => ['required_with:vote_packages', 'integer', 'min:1'],
            'vote_packages.*.price'   => ['required_with:vote_packages', 'integer', 'min:0'],
            'vote_packages.*.label'   => ['required_with:vote_packages', 'string', 'max:100'],
            'vote_packages.*.popular' => ['nullable', 'boolean'],
            'allow_free_vote'         => ['nullable', 'boolean'],
            'freeze_leaderboard'      => ['nullable', 'boolean'],
            'event_id'                => ['nullable', 'integer'],
            'tier'                    => ['nullable', 'string', 'in:premier,sekunder,tersier'],
            'sort_order'              => ['nullable', 'integer', 'min:1'],
            'theme_color'             => ['nullable', 'string', 'max:50'],
        ];
    }
}
