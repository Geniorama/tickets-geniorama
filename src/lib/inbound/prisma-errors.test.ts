import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isUniqueViolation, ticketUniqueClash, uniqueTargets } from "@/lib/prisma-errors";

function driverError(cause: Record<string, unknown>) {
  return { code: "P2002", meta: { modelName: "Ticket", driverAdapterError: { name: "DriverAdapterError", cause } } };
}

const byNumber = driverError({
  kind: "UniqueConstraintViolation",
  constraint: { fields: ["prefix", "number"] },
  originalCode: "23505",
  originalMessage: 'duplicate key value violates unique constraint "tickets_prefix_number_nonzero_key"',
});
const byRef = driverError({
  kind: "UniqueConstraintViolation",
  constraint: { fields: ["external_ref"] },
  originalCode: "23505",
  originalMessage: 'duplicate key value violates unique constraint "tickets_external_ref_key"',
});

describe("Prisma 7 unique violations", () => {
  it("collects columns and index name from driverAdapterError", () => {
    assert.deepEqual(uniqueTargets(byNumber), ["prefix", "number", "tickets_prefix_number_nonzero_key"]);
    assert.deepEqual(uniqueTargets(byRef), ["external_ref", "tickets_external_ref_key"]);
  });

  it("tells a repeated number from a repeated external_ref", () => {
    assert.equal(ticketUniqueClash(byNumber), "number");
    assert.equal(ticketUniqueClash(byRef), "external_ref");
  });

  it("works from the index name or the message alone", () => {
    assert.equal(ticketUniqueClash(driverError({ constraint: { index: "tickets_external_ref_key" } })), "external_ref");
    assert.equal(
      ticketUniqueClash(
        driverError({ originalMessage: "llave duplicada viola restricción de unicidad «tickets_prefix_number_nonzero_key»" }),
      ),
      "number",
    );
  });

  it("still reads the classic meta.target", () => {
    assert.equal(ticketUniqueClash({ code: "P2002", meta: { target: ["externalRef"] } }), "external_ref");
    assert.equal(ticketUniqueClash({ code: "P2002", meta: { target: ["prefix", "number"] } }), "number");
  });

  it("does not guess when there is no detail or it is another error", () => {
    assert.equal(ticketUniqueClash({ code: "P2002" }), null);
    assert.deepEqual(uniqueTargets(null), []);
    assert.equal(isUniqueViolation({ code: "P2025" }), false);
    assert.equal(ticketUniqueClash({ ...byRef, code: "P2025" }), null);
  });
});
