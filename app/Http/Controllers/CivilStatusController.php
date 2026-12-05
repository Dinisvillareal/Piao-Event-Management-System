<?php

namespace App\Http\Controllers;

use App\Models\CivilStatus;
use App\Models\ActivityLog;
use App\Support\ArchiveReason;
use Illuminate\Http\Request;

class CivilStatusController extends Controller
{
    public function index()
    {
        return response()->json(CivilStatus::orderBy('label')->get());
    }

    public function store(Request $request)
    {
        // One change at a time per list: the "already exists" / "still in use"
        // checks and the write that follows must not be interleaved with
        // another staff member's change to the same list.
        return $this->exclusively('lookup:civil_statuses', fn () => $this->storeLocked($request));
    }

    private function storeLocked(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'label'      => 'required|string|max:50',
            'sort_order' => 'nullable|integer|min:0|max:9999',
        ]);

        if (CivilStatus::whereRaw('LOWER(TRIM(label)) = ?', [mb_strtolower(trim($request->label))])->exists()) {
            return response()->json([
                'errors' => ['label' => ["\"{$request->label}\" already exists."]],
            ], 422);
        }

        $status = CivilStatus::create([
            'label'      => $request->label,
            'sort_order' => $request->sort_order ?? ((int) CivilStatus::max('sort_order') + 1),
        ]);

        CivilStatus::forgetCache();
        $this->createLog('Create Civil Status', 'Profiling Settings', "Created civil status '{$status->label}'");

        return response()->json($status, 201);
    }

    public function update(Request $request, $id)
    {
        // One change at a time per list: the "already exists" / "still in use"
        // checks and the write that follows must not be interleaved with
        // another staff member's change to the same list.
        return $this->exclusively('lookup:civil_statuses', fn () => $this->updateLocked($request, $id));
    }

    private function updateLocked(Request $request, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $status = CivilStatus::findOrFail($id);

        $request->validate([
            'label'      => 'required|string|max:50',
            'sort_order' => 'nullable|integer|min:0|max:9999',
        ]);

        if (CivilStatus::whereRaw('LOWER(TRIM(label)) = ?', [mb_strtolower(trim($request->label))])->where('id', '!=', $status->id)->exists()) {
            return response()->json([
                'errors' => ['label' => ["\"{$request->label}\" already exists."]],
            ], 422);
        }

        $status->update([
            'label'      => $request->label,
            'sort_order' => $request->sort_order ?? $status->sort_order,
        ]);

        CivilStatus::forgetCache();
        $this->createLog('Update Civil Status', 'Profiling Settings', "Updated civil status '{$status->label}'");

        return response()->json($status);
    }

    public function destroy(Request $request, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $reason = ArchiveReason::from($request);

        // One change at a time per list: the "already exists" / "still in use"
        // checks and the write that follows must not be interleaved with
        // another staff member's change to the same list.
        return $this->exclusively('lookup:civil_statuses', fn () => $this->destroyLocked($id, $reason));
    }

    private function destroyLocked($id, string $reason)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $status = CivilStatus::findOrFail($id);

        // Guard against silently breaking a resident's recorded civil
        // status or a membership's eligibility rule -- mirrors
        // Membership::hasResidentsAssigned() / InventoryController's own
        // "still in use" checks.
        if ($status->users()->exists() || $status->memberships()->exists()) {
            return response()->json([
                'message' => "Archive Failed: \"{$status->label}\" is currently in use.",
            ], 422);
        }

        $name = $status->label;
        // Record who archived it before soft-deleting -- otherwise the
        // Archive page has nothing to show but "SYSTEM".
        $status->deleted_by = auth()->user()->user_code;
        $status->save();
        $status->delete();
        // The reason is stored right after the soft delete: the database only allows a reason on an archived row.
        $status->archive_reason = $reason;
        $status->save();

        CivilStatus::forgetCache();
        $this->createLog('Archive', 'Archive', "Archived civil status '{$name}' — Reason: {$reason}");

        return response()->json(['message' => 'Civil status deleted successfully']);
    }

    public function restore(Request $request, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $reason = ArchiveReason::from($request, 'restoring');

        // One change at a time per list: the "already exists" / "still in use"
        // checks and the write that follows must not be interleaved with
        // another staff member's change to the same list.
        return $this->exclusively('lookup:civil_statuses', fn () => $this->restoreLocked($id, $reason));
    }

    private function restoreLocked($id, string $reason)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $status = CivilStatus::onlyTrashed()->findOrFail($id);
        $status->deleted_by = null;
        $status->archive_reason = null;
        $status->restore();

        CivilStatus::forgetCache();
        $this->createLog('Unarchive', 'Archive', "Restored civil status '{$status->label}' from the archive — Reason: {$reason}");

        return response()->json(['message' => 'Civil status restored successfully']);
    }
}
