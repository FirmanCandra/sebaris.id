<?php

namespace App\Http\Requests\Admin;

use Illuminate\Foundation\Http\FormRequest;

class EventRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            'thumbnail' => $this->hasFile('thumbnail') ? ['image', 'max:3072'] : ['nullable'],
            'start_date' => ['nullable', 'date'],
            'start_time' => ['nullable', 'regex:/^([01][0-9]|2[0-3]):[0-5][0-9]$/'],
            'end_date' => ['nullable', 'date', 'after_or_equal:start_date'],
            'end_time' => ['nullable', 'regex:/^([01][0-9]|2[0-3]):[0-5][0-9]$/'],
            'status' => ['nullable', 'in:active,inactive'],
            'theme_color' => ['nullable', 'string', 'max:50'],
        ];
    }
}
