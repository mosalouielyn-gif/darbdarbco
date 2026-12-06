<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\PayrollSourceCorrectionWorkflow;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PayrollSourceCorrectionController extends Controller
{
    public function show(int $id, PayrollSourceCorrectionWorkflow $workflow): JsonResponse
    {
        return response()->json($workflow->correctionRequestForClerk($id));
    }

    public function update(Request $request, int $id, PayrollSourceCorrectionWorkflow $workflow): JsonResponse
    {
        $payload = $request->validate([
            'quantities' => ['required', 'array:class_a_big_hands,class_a_small_hands,class_a_cps,class_b_big_hands,class_b_small_hands,class_b_cps,special_product'],
            'quantities.class_a_big_hands' => ['required', 'integer', 'min:0', 'max:4294967295'],
            'quantities.class_a_small_hands' => ['required', 'integer', 'min:0', 'max:4294967295'],
            'quantities.class_a_cps' => ['required', 'integer', 'min:0', 'max:4294967295'],
            'quantities.class_b_big_hands' => ['required', 'integer', 'min:0', 'max:4294967295'],
            'quantities.class_b_small_hands' => ['required', 'integer', 'min:0', 'max:4294967295'],
            'quantities.class_b_cps' => ['required', 'integer', 'min:0', 'max:4294967295'],
            'quantities.special_product' => ['required', 'integer', 'min:0', 'max:4294967295'],
            'reason' => ['required', 'string', 'min:5', 'max:2000'],
        ]);

        $actor = $request->user();
        abort_unless($actor instanceof User, 401, 'Authentication is required.');

        $result = $workflow->correctSource(
            $actor,
            $id,
            $payload['quantities'],
            trim($payload['reason']),
        );

        return response()->json([
            'message' => 'The flagged production record was corrected. Payroll Personnel has been notified to refresh the returned payroll.',
            ...$result,
        ]);
    }
}
