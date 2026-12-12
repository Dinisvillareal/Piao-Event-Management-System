<?php

namespace App\Http\Controllers;

use App\Services\FacebookService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class IntegrationController extends Controller
{
    // Adviser recommendation: "2 in 1 — Facebook Page (Developer Portal / API)"
    public function facebookStatus(FacebookService $fb)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        return response()->json($fb->status());
    }

    /**
     * Public link to the barangay's Facebook Page, for the Facebook button in the
     * Notifications header. Any signed-in user may read it; it only exposes the
     * public page address, never the access token.
     */
    public function facebookLink(FacebookService $fb)
    {
        // The link staff typed on the Integrations page wins; otherwise build it from the connected Page ID.
        $url = $fb->pageUrl();
        if (!$url) {
            $pageId = $fb->isConnected() ? ($fb->settings()->value['page_id'] ?? null) : null;
            $url = $pageId ? 'https://www.facebook.com/' . rawurlencode((string) $pageId) : null;
        }

        return response()->json(['url' => $url]);
    }

    /** Staff set (or clear) the Facebook link the Facebook buttons open. */
    public function saveFacebookLink(Request $request, FacebookService $fb)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $url = trim((string) $request->input('url', ''));
        if ($url !== '') {
            $host = strtolower((string) parse_url($url, PHP_URL_HOST));
            $host = preg_replace('/^(www\.|m\.|web\.)/', '', $host);
            $okHost = in_array($host, ['facebook.com', 'fb.com', 'fb.me', 'm.me'], true);
            if (!$okHost || !str_starts_with(strtolower($url), 'https://') || strlen($url) > 300) {
                return response()->json(['message' => 'Enter a Facebook link that starts with https:// (for example https://www.facebook.com/yourbarangay).'], 422);
            }
        }

        $old = $fb->pageUrl();
        $fb->setPageUrl($url !== '' ? $url : null);

        if ($url === '') {
            if ($old) { $this->createLog('Update', 'Integrations', 'Removed the Facebook link'); }
        } elseif (!$old) {
            $this->createLog('Update', 'Integrations', "Set the Facebook link to {$url}");
        } elseif ($old !== $url) {
            $this->createLog('Update', 'Integrations', "Changed the Facebook link from {$old} to {$url}");
        }

        return response()->json(['message' => 'Facebook link saved.', 'status' => $fb->status()]);
    }

    public function connectFacebook(Request $request, FacebookService $fb)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'page_id' => 'required|string|max:100',
            'access_token' => 'required|string',
        ]);

        $fb->connect($request->page_id, $request->access_token);
        $this->createLog('Update', 'Integrations', 'Connected the Facebook Page (Page ID ' . $request->page_id . ')');

        return response()->json(['message' => 'Facebook Page connected.', 'status' => $fb->status()]);
    }

    public function disconnectFacebook(FacebookService $fb)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $fb->disconnect();
        $this->createLog('Update', 'Integrations', 'Disconnected the Facebook Page');

        return response()->json(['message' => 'Facebook Page disconnected.']);
    }

    /**
     * Facebook Messenger webhook verification (GET) — public route, no auth.
     * Register this URL in the Meta Developer Portal along with FACEBOOK_VERIFY_TOKEN.
     */
    public function webhookVerify(Request $request)
    {
        $verifyToken = config('services.facebook.verify_token', 'piao-verify-token');

        if ($request->get('hub_mode') === 'subscribe' && $request->get('hub_verify_token') === $verifyToken) {
            return response($request->get('hub_challenge'), 200);
        }

        return response('Forbidden', 403);
    }

    /**
     * Receives Messenger events (e.g. a resident messaging the Page). Logged
     * for now — wire up auto-replies here once a real Page token is set.
     */
    public function webhookReceive(Request $request)
    {
        Log::info('Facebook webhook payload', $request->all());

        return response()->json(['status' => 'received']);
    }
}
