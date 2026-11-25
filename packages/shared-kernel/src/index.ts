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

export class ApplicationError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
