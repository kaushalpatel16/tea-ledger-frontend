import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient, HttpContext } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { SKIP_LOADER } from '../../services/loader.interceptor';

type ChaiStatus = 'requested' | 'brewing' | 'arrived';

interface ChaiRequest {
  id: string;
  name: string;
  chaiType: string;
  cups: number;
  sugar: string;
  status: ChaiStatus;
  createdAt?: string;
  remindedAt?: string | null;
}

const REMIND_AFTER_MS = 30 * 60 * 1000;

const STORAGE_KEY = 'tm_chai_request_id';
const STEPS: { key: ChaiStatus; label: string }[] = [
  { key: 'requested', label: 'Haji call nathi kari' },
  { key: 'brewing', label: 'Call kari didho che, aave che' },
  { key: 'arrived', label: 'Chai aavi gai' },
];

/** Public page (no login): ask for chai by name and follow its status. */
@Component({
  selector: 'tl-chai',
  imports: [FormsModule, DatePipe],
  templateUrl: './chai.html',
  styleUrl: './chai.css',
})
export class Chai implements OnDestroy {
  private http = inject(HttpClient);
  private base = `${environment.apiBase}/chai-requests`;
  private timer: ReturnType<typeof setInterval> | null = null;
  // This public page never uses the full-page loader; the button shows its own spinner.
  private ctx = new HttpContext().set(SKIP_LOADER, true);

  readonly steps = STEPS;

  /** This visitor's own request. */
  request = signal<ChaiRequest | null>(null);
  /** An open request (requested or brewing) from someone else: blocks new requests. */
  blocker = signal<ChaiRequest | null>(null);
  loading = signal(true);
  reminding = signal(false);
  /** Ticks so the reminder button appears by itself once 30 minutes have passed. */
  now = signal(Date.now());
  submitting = signal(false);
  error = signal('');

  name = '';

  /** The request whose status the timeline shows. */
  shown = computed(() => this.request() ?? this.blocker());

  // Index of the furthest step reached (-1 when nothing to show).
  reached = computed(() => {
    const r = this.shown();
    return r ? STEPS.findIndex((s) => s.key === r.status) : -1;
  });

  /** Own request, still not arrived, 30+ minutes old, and not reminded yet. */
  canRemind = computed(() => {
    const r = this.request();
    if (!r || r.status === 'arrived' || r.remindedAt || !r.createdAt) return false;
    return this.now() - new Date(r.createdAt).getTime() >= REMIND_AFTER_MS;
  });

  constructor() {
    const savedName = localStorage.getItem('tm_chai_name');
    if (savedName) this.name = savedName;

    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) {
      this.checkBlocker(true);
      return;
    }
    this.http.get<ChaiRequest>(`${this.base}/${saved}`, { context: this.ctx }).subscribe({
      next: (r) => {
        this.request.set(r);
        this.loading.set(false);
        this.startPolling();
      },
      error: () => {
        localStorage.removeItem(STORAGE_KEY);
        this.checkBlocker(true);
      },
    });
  }

  /** Is someone else's chai already on its way? */
  private checkBlocker(initial = false) {
    this.http.get<ChaiRequest | null>(`${this.base}/current`, { context: this.ctx }).subscribe({
      next: (r) => {
        this.blocker.set(r);
        if (initial) this.loading.set(false);
        if (r) this.startPolling();
        else this.stopPolling();
      },
      error: () => {
        if (initial) this.loading.set(false);
      },
    });
  }

  submit() {
    const name = this.name.trim();
    if (!name) {
      this.error.set('Tamaru naam lakho');
      return;
    }
    if (this.submitting()) return;
    this.submitting.set(true);
    this.error.set('');
    // Reload first: if a request is already open, show its latest status instead of adding another.
    this.http.get<ChaiRequest | null>(`${this.base}/current`, { context: this.ctx }).subscribe({
      next: (open) => {
        if (open) {
          this.blocker.set(open);
          this.submitting.set(false);
          this.startPolling();
        } else {
          this.create(name);
        }
      },
      // If the check itself fails, the server still refuses duplicates (409) below.
      error: () => this.create(name),
    });
  }

  private create(name: string) {
    this.http.post<ChaiRequest>(this.base, { name }, { context: this.ctx }).subscribe({
      next: (r) => {
        localStorage.setItem(STORAGE_KEY, r.id);
        localStorage.setItem('tm_chai_name', name);
        this.request.set(r);
        this.submitting.set(false);
        this.startPolling();
      },
      error: (err) => {
        // 409: another request is already open.
        if (err.status === 409 && err.error?.request) {
          this.blocker.set(err.error.request);
          this.startPolling();
        } else {
          this.error.set(err?.error?.error || 'Request moklaai nahi. Pachi try karo.');
        }
        this.submitting.set(false);
      },
    });
  }

  remind() {
    const r = this.request();
    if (!r || this.reminding()) return;
    this.reminding.set(true);
    this.error.set('');
    this.http.post<ChaiRequest>(`${this.base}/${r.id}/remind`, {}, { context: this.ctx }).subscribe({
      next: (fresh) => {
        this.request.set(fresh);
        this.reminding.set(false);
      },
      error: (err) => {
        // 409: already reminded (e.g. from another tab) -> just show that state.
        if (err.status === 409 && err.error?.request) this.request.set(err.error.request);
        else this.error.set(err?.error?.error || 'Yaad aapavi shakya nahi. Pachi try karo.');
        this.reminding.set(false);
      },
    });
  }

  newRequest() {
    this.stopPolling();
    localStorage.removeItem(STORAGE_KEY);
    this.request.set(null);
    this.checkBlocker();
  }

  stepState(i: number): 'done' | 'current' | 'todo' {
    const r = this.reached();
    if (i < r) return 'done';
    if (i === r) return r === STEPS.length - 1 ? 'done' : 'current';
    return 'todo';
  }

  private startPolling() {
    this.stopPolling();
    if (this.request()?.status === 'arrived') return;
    this.timer = setInterval(() => {
      this.now.set(Date.now());
      const own = this.request();
      if (own) {
        this.http.get<ChaiRequest>(`${this.base}/${own.id}`, { context: this.ctx }).subscribe({
          next: (fresh) => {
            this.request.set(fresh);
            if (fresh.status === 'arrived') this.stopPolling();
          },
          error: () => {},
        });
      } else {
        // Waiting on someone else's chai: once it has arrived the form comes back.
        this.checkBlocker();
      }
    }, 5000);
  }

  private stopPolling() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  ngOnDestroy() {
    this.stopPolling();
  }
}
