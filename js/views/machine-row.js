// One machine in a list, opening its own page: on Customers & machines under its customer, and on a
// farm's Machines page under its location.

import { escape, attr } from "../ui.js";
import * as model from "../equipment-model.js";

/**
 * @param ctx {machines (every one in the list, to say what a header is on), options, viewer, storeName, busy}
 */
export function machineRow(machine, { machines, options, viewer, storeName, busy }) {
  const type = machine.equipment_type ?? "tractor";
  const details = [
    model.isHeader(machine) ? model.attachedWords(machines, machine) : "",
    model.isHeader(machine) ? model.headerSummary(options, machine) : "",
    machine.serial_number ? `Serial ${machine.serial_number}` : "",
    machine.model_year ?? "",
    model.historyWords(machine, "finalized"),
    model.canEdit(viewer, machine.location_id) ? "" : `At ${storeName(machine.location_id)}`,
  ].filter(Boolean);
  return `
    <li>
      <button class="machine${machine.archived_at ? " archived" : ""}" data-action="open-machine" data-id="${escape(machine.id)}"${attr("disabled", busy)}>
        <span class="type-tag type-${escape(type)}">${escape(model.labelFor(options, "equipment_type", type))}</span>
        <span class="machine-text">
          <strong>${escape(model.machineName(machine))}</strong>${machine.archived_at ? ' <span class="tag">Archived</span>' : ""}${machine.customer_changed ? ' <span class="tag tag-customer">Changed by the customer</span>' : ""}
          <span class="hint">${details.map(escape).join(" · ")}</span>
        </span>
        <span class="chevron" aria-hidden="true">›</span>
      </button>
    </li>`;
}
