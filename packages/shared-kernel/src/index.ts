export {
  procedureDetailErrors,
  procedureFieldActive,
  procedureFields,
  procedureFormById,
  procedureForms,
  procedureServiceCharges,
  quantityForAssociatedService,
  quantityForProcedureForm,
  readServices,
  readStaff,
  readText,
  serviceMatches,
} from "./procedure-forms.js";
export type {
  ProcedureDetailValue,
  ProcedureDetails,
  ProcedureField,
  ProcedureFieldKind,
  ProcedureFormDefinition,
  ProcedureFormSection,
  ProcedureServiceCharge,
  ProcedureServiceMatch,
  ProcedureServiceValue,
  ProcedureStaffValue,
} from "./procedure-forms.js";

export { invoiceCategories, invoiceLayout } from "./invoice-layout.js";
export type { InvoiceCategory, InvoiceCategoryBlock, InvoiceDisplayRow, InvoiceLayoutLine, InvoiceLayoutVisit, InvoiceVisitBlock } from "./invoice-layout.js";

export class ApplicationError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
