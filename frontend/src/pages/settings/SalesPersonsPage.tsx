import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api, { getApiErrorMessage } from '../../api/client';
import StatusToasts from '../../components/StatusToasts';
import { fetchCompanyProfile } from '../../features/invoices/api';
import { invoiceQueryKeys } from '../../features/invoices/queryKeys';
import {
  addSalesPerson,
  fetchSalesPersons,
  salesPersonQueryKeys,
  updateSalesPerson,
} from '../../features/salesPersons/api';
import { duplicateNameError, splitSalesPersons } from '../../features/salesPersons/salesPersons';
import type { CompanyProfile, SalesPerson } from '../../types/api';
import { forgetSalesPersonId } from '../../utils/invoiceComposerPrefs';
import { activeCompanyId } from '../../utils/getStarted';
import { SAVE_FAILED_MESSAGE, isConnectionOrServerError } from '../../utils/saveFeedback';

/** What went wrong, in words: the server's reason (a duplicate name), never a raw network error. */
function saveError(err: unknown): string {
  return isConnectionOrServerError(err) ? SAVE_FAILED_MESSAGE : getApiErrorMessage(err, SAVE_FAILED_MESSAGE);
}

/**
 * Settings › Sales persons (#1483): the on/off tick, then the list of names.
 * Admin and manager only (App.tsx guards the route, the API checks too).
 */
export default function SalesPersonsPage() {
  const queryClient = useQueryClient();
  const companyQuery = useQuery({ queryKey: invoiceQueryKeys.company, queryFn: fetchCompanyProfile });
  const company = companyQuery.data ?? null;
  /** The tick while its save is on the way, so it moves at once. */
  const [pendingOn, setPendingOn] = useState<boolean | null>(null);
  const [toggleState, setToggleState] = useState<'idle' | 'saved' | 'failed'>('idle');
  const enabled = pendingOn ?? Boolean(company?.enable_sales_persons);

  async function toggle(next: boolean) {
    if (!company || pendingOn !== null) return;
    setPendingOn(next);
    setToggleState('idle');
    try {
      // Only the name (required) and this setting: every field left out keeps what is saved.
      const res = await api.put<CompanyProfile>('/company/', { name: company.name, enable_sales_persons: next });
      queryClient.setQueryData(invoiceQueryKeys.company, res.data);
      // The composer, the Invoice Feed and the sidebar read the setting from these.
      void queryClient.invalidateQueries({ queryKey: ['company-setup-required'] });
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      // Off and on again starts the next bill at None.
      if (!next) forgetSalesPersonId(activeCompanyId());
      setToggleState('saved');
    } catch {
      setToggleState('failed');
    } finally {
      setPendingOn(null);
    }
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Settings</p>
          <h1 className="page-title">Sales persons</h1>
          <p className="section-copy">Pick who made each sale, then see each person’s sales and what is still due.</p>
        </div>
      </section>

      {companyQuery.isLoading ? (
        <div className="empty-state">Loading…</div>
      ) : (
        <>
          <section className="panel stack" aria-labelledby="sales-person-toggle-title">
            <div className="panel__header">
              <div>
                <p className="eyebrow">On / off</p>
                <h2 className="nav-panel__title" id="sales-person-toggle-title">Sales person on bills</h2>
              </div>
            </div>
            <div className="field field--full">
              <div className="sales-person-toggle">
                <input
                  id="sales-person-enabled"
                  type="checkbox"
                  checked={enabled}
                  disabled={!company}
                  aria-describedby={`sales-person-enabled-hint${toggleState === 'failed' ? ' sales-person-enabled-error' : ''}`}
                  onChange={(event) => void toggle(event.target.checked)}
                />
                <label htmlFor="sales-person-enabled">Pick a sales person on sales bills</label>
                <span className="field-hint sales-person-toggle__status" role="status">
                  {toggleState === 'saved' ? 'Saved' : ''}
                </span>
              </div>
              <small className="field-hint sales-person-toggle__hint" id="sales-person-enabled-hint">
                Adds an optional “Sales person” box to sales bills and a “Sales by person” report. Off: both are hidden. Names already on bills are kept.
              </small>
              {toggleState === 'failed' ? (
                <p className="field-error sales-person-toggle__hint" id="sales-person-enabled-error" role="alert">
                  {SAVE_FAILED_MESSAGE}
                </p>
              ) : null}
            </div>
          </section>

          {company?.enable_sales_persons ? <SalesPersonList /> : null}
        </>
      )}
    </div>
  );
}

function SalesPersonList() {
  const queryClient = useQueryClient();
  const listQuery = useQuery({
    queryKey: salesPersonQueryKeys.list(true),
    queryFn: () => fetchSalesPersons(true),
  });
  const persons = listQuery.data ?? [];
  const { active, removed } = splitSalesPersons(persons);

  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);

  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState('');
  const [renameError, setRenameError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const [toastError, setToastError] = useState('');
  const [toastSuccess, setToastSuccess] = useState('');

  /** The list, and every other screen's copy of it (the composer's active names). */
  async function refresh(next?: SalesPerson[]) {
    if (next) queryClient.setQueryData(salesPersonQueryKeys.list(true), next);
    await queryClient.invalidateQueries({ queryKey: salesPersonQueryKeys.all });
  }

  /** The list with one row swapped for the saved one, kept A–Z like the server sorts it. */
  function withSaved(saved: SalesPerson): SalesPerson[] {
    const others = persons.filter((person) => person.id !== saved.id);
    return [...others, saved].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id - b.id);
  }

  async function add() {
    const name = newName.trim();
    if (!name || addingRef.current) return;
    const duplicate = duplicateNameError(name, persons);
    if (duplicate) {
      setAddError(duplicate);
      return;
    }
    addingRef.current = true;
    setAdding(true);
    setAddError('');
    try {
      const saved = await addSalesPerson(name);
      setNewName('');
      await refresh(withSaved(saved));
    } catch (err) {
      setAddError(saveError(err));
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  }

  function startRename(person: SalesPerson) {
    setRenamingId(person.id);
    setRenameText(person.name);
    setRenameError('');
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameText('');
    setRenameError('');
  }

  async function saveRename(person: SalesPerson) {
    const name = renameText.trim();
    if (!name || busyId !== null) return;
    if (name === person.name) {
      cancelRename();
      return;
    }
    const duplicate = duplicateNameError(name, persons, person.id);
    if (duplicate) {
      setRenameError(duplicate);
      return;
    }
    setBusyId(person.id);
    setRenameError('');
    try {
      const saved = await updateSalesPerson(person.id, { name });
      cancelRename();
      await refresh(withSaved(saved));
      // Every bill shows the new name.
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
    } catch (err) {
      setRenameError(saveError(err));
    } finally {
      setBusyId(null);
    }
  }

  async function setActive(person: SalesPerson, isActive: boolean) {
    if (busyId !== null) return;
    setBusyId(person.id);
    setToastError('');
    try {
      const saved = await updateSalesPerson(person.id, { is_active: isActive });
      if (!isActive) {
        // The next new bill starts at None rather than at a removed name.
        forgetSalesPersonId(activeCompanyId(), person.id);
        setToastSuccess(`${saved.name} removed. Old bills keep the name.`);
        if (renamingId === person.id) cancelRename();
      }
      await refresh(withSaved(saved));
    } catch (err) {
      setToastError(saveError(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel stack" aria-labelledby="sales-person-list-title">
      <StatusToasts
        error={toastError}
        success={toastSuccess}
        onClearError={() => setToastError('')}
        onClearSuccess={() => setToastSuccess('')}
      />
      <div className="panel__header">
        <div>
          <p className="eyebrow">Your team</p>
          <h2 className="nav-panel__title" id="sales-person-list-title">Sales persons</h2>
        </div>
      </div>

      <div className="field">
        <label htmlFor="sales-person-new">Add a sales person</label>
        <div className="sales-person-add">
          <input
            id="sales-person-new"
            className="input"
            placeholder="Name, e.g. Ravi Kumar"
            maxLength={100}
            value={newName}
            aria-invalid={addError ? true : undefined}
            aria-describedby={`sales-person-new-hint${addError ? ' sales-person-new-error' : ''}`}
            onChange={(event) => {
              setNewName(event.target.value);
              if (addError) setAddError('');
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void add();
              }
            }}
          />
          <button
            type="button"
            className="button button--primary"
            disabled={!newName.trim() || adding}
            aria-busy={adding || undefined}
            onClick={() => void add()}
          >
            Add
          </button>
        </div>
        {addError ? <p className="field-error" id="sales-person-new-error" role="alert">{addError}</p> : null}
        <small className="field-hint" id="sales-person-new-hint">Just a name. They don’t need a login.</small>
      </div>

      {listQuery.isLoading ? (
        <p className="muted-text">Loading…</p>
      ) : listQuery.isError ? (
        <div className="field">
          <p className="field-error" role="alert">Couldn’t load your sales persons. Check your internet and try again.</p>
          <button type="button" className="button button--ghost button--small sales-person-row__button" onClick={() => void listQuery.refetch()}>
            Retry
          </button>
        </div>
      ) : (
        <>
          {active.length === 0 ? (
            <p className="muted-text">No sales persons yet. Add the people who sell for you.</p>
          ) : (
            <div className="stack sales-person-list">
              {active.map((person) => (
                renamingId === person.id ? (
                  <div key={person.id} className="stack sales-person-row sales-person-row--editing">
                    <div className="field">
                      <label htmlFor={`sales-person-rename-${person.id}`}>Rename {person.name}</label>
                      <input
                        id={`sales-person-rename-${person.id}`}
                        className="input"
                        maxLength={100}
                        value={renameText}
                        autoFocus
                        aria-invalid={renameError ? true : undefined}
                        aria-describedby={`sales-person-rename-hint-${person.id}${renameError ? ` sales-person-rename-error-${person.id}` : ''}`}
                        onChange={(event) => {
                          setRenameText(event.target.value);
                          if (renameError) setRenameError('');
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void saveRename(person);
                          } else if (event.key === 'Escape') {
                            cancelRename();
                          }
                        }}
                      />
                      {renameError ? (
                        <p className="field-error" id={`sales-person-rename-error-${person.id}`} role="alert">{renameError}</p>
                      ) : null}
                      <small className="field-hint" id={`sales-person-rename-hint-${person.id}`}>
                        Changes the name on all of {person.name}’s bills too. For a new person, add them instead.
                      </small>
                    </div>
                    <div className="sales-person-row__actions">
                      <button
                        type="button"
                        className="button button--primary button--small sales-person-row__button"
                        disabled={!renameText.trim() || busyId === person.id}
                        aria-busy={busyId === person.id || undefined}
                        onClick={() => void saveRename(person)}
                      >
                        Save
                      </button>
                      <button type="button" className="button button--ghost button--small sales-person-row__button" onClick={cancelRename}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div key={person.id} className="sales-person-row">
                    <div className="sales-person-row__name"><strong>{person.name}</strong></div>
                    <button
                      type="button"
                      className="button button--ghost button--small sales-person-row__button"
                      aria-label={`Rename ${person.name}`}
                      onClick={() => startRename(person)}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="button button--ghost button--small sales-person-row__button"
                      aria-label={`Remove ${person.name}`}
                      disabled={busyId === person.id}
                      onClick={() => void setActive(person, false)}
                    >
                      Remove
                    </button>
                  </div>
                )
              ))}
            </div>
          )}

          {removed.length > 0 ? (
            <>
              <p className="eyebrow sales-person-removed-title">Removed · not offered on new bills</p>
              <div className="stack sales-person-list">
                {removed.map((person) => (
                  <div key={person.id} className="sales-person-row sales-person-row--removed">
                    <div className="sales-person-row__name">
                      <span className="sales-person-row__removed-name">{person.name}</span>
                      <div className="table-subtext">Old bills keep this name</div>
                    </div>
                    <button
                      type="button"
                      className="button button--ghost button--small sales-person-row__button"
                      aria-label={`Bring back ${person.name}`}
                      disabled={busyId === person.id}
                      onClick={() => void setActive(person, true)}
                    >
                      Bring back
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
