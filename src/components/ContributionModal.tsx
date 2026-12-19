import { useEffect, useState, type FormEvent } from 'react';
import Button from './ui/Button';
import Modal from './ui/Modal';
import { getAllMembers } from '../lib/queries/members';
import { parseAmountToCents } from '../lib/financeCalculations';
import {
  AVAILABLE_CONTRIBUTION_CATEGORIES,
  COLLECTIVE_CONTRIBUTION_CATEGORIES,
  COLLECTIVE_CONTRIBUTOR,
  PAYMENT_METHODS,
  contributionCategoryLabel,
  type Contribution,
  type ContributionCategory,
  type ContributionFormData,
  type PaymentMethod,
} from '../types/contributions';
import type { Member } from '../types/member';

interface ContributionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: ContributionFormData) => Promise<void>;
  contribution?: Contribution | null;
  saving?: boolean;
  collective?: boolean;
}

const today = () => new Date().toISOString().slice(0, 10);
const inputClass = 'mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const labelClass = 'block text-sm font-medium text-slate-700';

const memberLabel = (m: Member) => `${m.first_name ?? ''} ${m.surname ?? ''}`.trim() || 'Unnamed member';

export default function ContributionModal({ isOpen, onClose, onSave, contribution, saving = false, collective = false }: ContributionModalProps) {
  const [members, setMembers] = useState<Member[]>([]);
  const [memberId, setMemberId] = useState('');
  const [guestName, setGuestName] = useState('');
  const [isGuest, setIsGuest] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [category, setCategory] = useState<ContributionCategory>('Building Fund');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [paymentDate, setPaymentDate] = useState(today());
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setMemberId(contribution?.member_id ?? '');
    setGuestName(contribution?.guest_name ?? '');
    setIsGuest(Boolean(contribution && !contribution.member_id));
    setMemberQuery('');
    setListOpen(false);
    setCategory(contribution?.category ?? (collective ? 'Sunday Offering' : 'Building Fund'));
    setAmount(contribution ? String(contribution.amount) : '');
    setMethod(contribution?.payment_method ?? 'Cash');
    setPaymentDate(contribution?.payment_date ?? today());
    setReference(contribution?.reference_number ?? '');
    setNotes(contribution?.notes ?? '');
    let active = true;
    if (!collective) {
      getAllMembers()
        .then((rows) => { if (active) setMembers(rows); })
        .catch((err) => console.error('Failed to load members', err));
    }
    return () => { active = false; };
  }, [isOpen, contribution, collective]);

  const selectedMember = members.find((m) => m.id === memberId);
  const query = memberQuery.trim().toLowerCase();
  const matches = members
    .filter((m) => !query || memberLabel(m).toLowerCase().includes(query))
    .slice(0, 8);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const amountCents = parseAmountToCents(amount);
    if (!collective && isGuest && !guestName.trim()) return setError('Enter the guest/visitor name.');
    if (!collective && !isGuest && !memberId) return setError('Search and select a member, or choose Guest / Visitor.');
    if (amountCents === null || amountCents <= 0) return setError('Amount must be greater than zero and have no more than two decimal places.');
    if (!paymentDate) return setError('Payment date is required.');
    setError('');
    const selected = members.find((m) => m.id === memberId);
    const contributorName = collective ? COLLECTIVE_CONTRIBUTOR : isGuest
      ? guestName.trim()
      : `${selected?.first_name ?? ''} ${selected?.surname ?? ''}`.trim() || null;
    await onSave({
      member_id: collective || isGuest ? null : memberId,
      guest_name: collective ? COLLECTIVE_CONTRIBUTOR : isGuest ? guestName.trim() : null,
      contributor_name: contributorName,
      category,
      amount: amountCents / 100,
      payment_method: method,
      payment_date: paymentDate,
      reference_number: reference.trim() || null,
      notes: notes.trim() || null,
    });
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={collective ? (contribution ? 'Edit Collective Collection' : 'Record Collective Collection') : (contribution ? 'Edit Contribution' : 'Record Contribution')} maxWidth="xl" blueHeader>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        {collective ? <p className="text-sm text-slate-600">Record the total collected from the congregation. No member is attached.</p> : <div>
          <div className="flex items-center justify-between gap-2">
            <span className={labelClass}>{isGuest ? 'Guest / visitor' : 'Member'}</span>
            <button
              type="button"
              aria-pressed={isGuest}
              onClick={() => { setIsGuest((v) => !v); setMemberId(''); setMemberQuery(''); setListOpen(false); }}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${isGuest ? 'border-primary bg-primary text-white' : 'border-stone-300 bg-white text-slate-700 hover:bg-stone-50'}`}
            >
              Guest / Visitor
            </button>
          </div>
          {isGuest ? (
            <input className={inputClass} placeholder="Guest / visitor name" value={guestName} onChange={(e) => setGuestName(e.target.value)} />
          ) : selectedMember ? (
            <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900">
              <span className="truncate">{memberLabel(selectedMember)}</span>
              <button type="button" className="text-xs font-semibold text-primary" onClick={() => { setMemberId(''); setMemberQuery(''); setListOpen(true); }}>Change</button>
            </div>
          ) : (
            <div className="relative">
              <input
                className={inputClass}
                placeholder="Search member by name..."
                autoComplete="off"
                value={memberQuery}
                onFocus={() => setListOpen(true)}
                onChange={(e) => { setMemberQuery(e.target.value); setListOpen(true); }}
              />
              {listOpen && (
                <ul className="absolute left-0 right-0 z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-stone-200 bg-white p-1 shadow-xl">
                  {matches.length === 0 && <li className="px-3 py-3 text-center text-sm text-slate-500">No members found</li>}
                  {matches.map((m) => (
                    <li key={m.id}>
                      <button type="button" className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-stone-50" onClick={() => { setMemberId(m.id); setListOpen(false); }}>{memberLabel(m)}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>Category
            <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as ContributionCategory)}>
              {!collective && !AVAILABLE_CONTRIBUTION_CATEGORIES.includes(category) && <option value={category} disabled>{contributionCategoryLabel(category)} (existing record)</option>}
              {(collective ? COLLECTIVE_CONTRIBUTION_CATEGORIES : AVAILABLE_CONTRIBUTION_CATEGORIES).map((c) => <option key={c} value={c}>{contributionCategoryLabel(c)}</option>)}
            </select>
          </label>
          <label className={labelClass}>Amount (GH₵)
            <input className={inputClass} type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className={labelClass}>Payment method
            <select className={inputClass} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className={labelClass}>Payment date
            <input className={inputClass} type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
          </label>
        </div>
        <label className={labelClass}>Reference # (MoMo / Cheque)
          <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} />
        </label>
        <label className={labelClass}>Notes
          <textarea className={inputClass} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {error && <p className="text-sm font-medium text-danger">{error}</p>}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" loading={saving}>{contribution ? 'Save Changes' : 'Record'}</Button>
        </div>
      </form>
    </Modal>
  );
}
