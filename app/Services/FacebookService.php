<?php

namespace App\Services;

use App\Models\IntegrationSetting;
use Illuminate\Support\Facades\Http;

/**
 * Adviser recommendation: "2 in 1 — Facebook Page (Developer Portal / API)
 * + Text/physical QR ID". This service posts event announcements to the
 * barangay's connected Facebook Page via the Graph API, as a second
 * notification channel alongside in-app notifications and the printed/QR
 * check-in flow (see ScanView's Manual/Physical ID tab).
 */
class FacebookService
{
    public function settings(): ?IntegrationSetting
    {
        return IntegrationSetting::where('key', 'facebook_page')->first();
    }

    public function isConnected(): bool
    {
        $s = $this->settings();
        return (bool) ($s && $s->is_enabled && !empty($s->value['page_id'] ?? null) && !empty($s->value['access_token'] ?? null));
    }

    public function status(): array
    {
        $s = $this->settings();
        return [
            'connected' => $this->isConnected(),
            'page_id' => $s->value['page_id'] ?? null,
            'connected_at' => $s->value['connected_at'] ?? null,
            'page_url' => $s->value['page_url'] ?? null,
        ];
    }

    public function connect(string $pageId, string $accessToken): IntegrationSetting
    {
        $keepUrl = $this->settings()->value['page_url'] ?? null;
        return IntegrationSetting::updateOrCreate(
            ['key' => 'facebook_page'],
            [
                'value' => [
                    'page_id' => $pageId,
                    'access_token' => $accessToken,
                    'connected_at' => now()->toIso8601String(),
                    'page_url' => $keepUrl,
                ],
                'is_enabled' => true,
            ]
        );
    }

    /** The Facebook link staff typed on the Integrations page (null when none). */
    public function pageUrl(): ?string
    {
        $url = $this->settings()->value['page_url'] ?? null;
        return $url ?: null;
    }

    /** Save (or clear, with null) the link the Facebook buttons open. Works with or without a connected Page. */
    public function setPageUrl(?string $url): void
    {
        $s = $this->settings();
        $value = $s->value ?? [];
        if ($url) { $value['page_url'] = $url; } else { unset($value['page_url']); }
        IntegrationSetting::updateOrCreate(
            ['key' => 'facebook_page'],
            ['value' => $value, 'is_enabled' => $s->is_enabled ?? false]
        );
    }

    public function disconnect(): void
    {
        IntegrationSetting::where('key', 'facebook_page')->update(['is_enabled' => false]);
    }

    /**
     * @return array{0: bool, 1: string} [success, message]
     */
    public function postEvent(string $title, string $message): array
    {
        $s = $this->settings();
        if (!$this->isConnected() || !$s) {
            return [false, 'Facebook Page is not connected yet.'];
        }

        $pageId = $s->value['page_id'];
        $token = $s->value['access_token'];
        $text = trim("{$title}\n\n{$message}");

        try {
            $response = Http::post("https://graph.facebook.com/v19.0/{$pageId}/feed", [
                'message' => $text,
                'access_token' => $token,
            ]);

            if ($response->successful()) {
                return [true, 'Posted to the Facebook Page.'];
            }

            return [false, $response->json('error.message') ?? 'Facebook API request failed.'];
        } catch (\Throwable $e) {
            // The technical detail (a network error can contain the request URL) goes to the log only.
            \Illuminate\Support\Facades\Log::warning('Facebook post failed: ' . $e->getMessage());

            return [false, 'Could not reach Facebook. Please try again later.'];
        }
    }
}
