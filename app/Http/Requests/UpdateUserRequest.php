<?php

namespace App\Http\Requests;

use App\Rules\StrongPassword;
use Illuminate\Foundation\Http\FormRequest;

class UpdateUserRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'first_name'       => 'sometimes|required|string|max:70',
            'last_name'        => 'sometimes|required|string|max:70',
            'middle_name'      => 'nullable|string|max:70',
            'suffix'           => 'nullable|string|max:10',

            // Barangay Captain / Secretary designation. One active holder per
            // post: the controller refuses a second holder unless the caller
            // explicitly confirms the replacement (replace_barangay_position).
            'barangay_position'         => 'nullable|in:captain,secretary',
            'replace_barangay_position' => 'nullable|boolean',

            // strips dashes before regex — frontend sends 0917-123-4567
            'contact_number'   => [
                'nullable',
                'string',
                function ($attribute, $value, $fail) {
                    if (!$value) return;
                    $stripped = preg_replace('/\D/', '', $value);
                    if (!preg_match('/^(\+?63|0)9\d{9}$/', $stripped)) {
                        $fail('The contact number format is invalid.');
                    }
                },
            ],

            'role'             => 'nullable|in:Staff,Resident',
            // Account rules (can't remove an existing account, a new one needs
            // a password) are enforced in UserController::update.
            'has_account'      => 'nullable|boolean',
            'password'         => ['nullable', 'string', new StrongPassword()],
            'validation_id'    => 'nullable|' . \App\Support\Uploads::IMAGE_RULE,
            'membership_ids'   => 'nullable|array',
            'membership_ids.*' => 'exists:memberships,id',

            // Adviser recommendation: "Profiling (Filter for Age)"
            'birth_date'       => 'nullable|date|after_or_equal:1900-01-01|before_or_equal:today',
            'place_of_birth'   => 'nullable|string|max:100',
            'citizenship'      => 'nullable|string|max:50',
            'occupation'       => 'nullable|string|max:100',
            'sector_other'     => 'nullable|string|max:100',
            'education_level'  => ['nullable', \Illuminate\Validation\Rule::in(\App\Models\User::EDUCATION_LEVELS)],
            'address'          => 'nullable|string|max:150',
            'civil_status_id'  => 'nullable|exists:civil_statuses,id',
            'current_status_ids'   => 'nullable|array',
            'current_status_ids.*' => 'integer|exists:current_statuses,id',
            'gender'           => 'nullable|in:Male,Female',

            // Real Household module -- link this resident to an existing
            // household record (see HouseholdController) instead of the
            // old free-text household_code/household_contact_number pair,
            // which never actually connected to the households table.
            'household_id'      => 'nullable|integer|exists:households,id',
            'is_household_head' => 'nullable|boolean',

            // UC-17: Switch Interface Language
            'preferred_language' => 'nullable|in:en,tl,ceb',
        ];
    }
}
