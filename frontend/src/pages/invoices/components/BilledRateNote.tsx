import { billedRateNote, currentRateButtonLabel } from '../billedRate';

type BilledRateNoteProps = {
  /** The line's item box, so the note's id follows the line's other hints. */
  boxId: string;
  billed: number;
  current: number;
  /** Set on a quotation or proforma being edited; left out on an invoice. */
  document?: 'quotation' | 'proforma';
  /** Bills only. A quotation has no button: its quoted rate cannot be changed from the screen (#1505). */
  onUseCurrent?: () => void;
};

/**
 * Under an old line of a bill being edited whose item's GST rate has changed
 * since it was billed (#1390): "Billed at 12% GST. The item is now 18%." and a
 * "Use 18%" button that prices the line at the item's rate today.
 */
export default function BilledRateNote({ boxId, billed, current, document, onUseCurrent }: BilledRateNoteProps) {
  return (
    <p id={`${boxId}-rate`} className="field-hint line-item__error line-item__error--rich line-item__error--rate" role="status">
      <span>{billedRateNote({ billed, current }, document ?? 'bill')}</span>
      {onUseCurrent ? (
        <button type="button" className="link-button link-button--tap line-item__fix" onClick={onUseCurrent}>
          {currentRateButtonLabel(current)}
        </button>
      ) : null}
    </p>
  );
}
