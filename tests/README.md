# Test Environment Notes

## Payroll Settlement

The `usd_per_harvest_half_up_v1_provisional` rule uses the proposed HALF_UP rounding policy for dummy-data testing only. It is not an official DARBCO settlement policy. Saved payrolls are recalculated and validated by the server.

The Manager approval opt-in is restricted to the explicitly configured local test environment. Positive- and zero-net test payrolls use the existing approval and settlement workflow. Negative-net payrolls may be approved for calculation review only: the audit record retains the demo-only designation, production records stay locked to that payroll, and material credit balances are not posted or cleared. This behavior does not establish a carry-forward or other operational settlement policy.
