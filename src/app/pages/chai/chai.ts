import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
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
}

const STORAGE_KEY = 'tm_chai_request_id';
const STEPS: { key: ChaiStatus; label: string }[] = [
  { key: 'requested', label: 'Haji call nathi kari' },
  { key: 'brewing', label: 'Call kari didho che, aave che' },
  { key: 'arrived', label: 'Chai aavi gai' },
];

/** Public page (no login): ask for chai by name and follow its status. */
@Component({
  selector: 'tl-chai',
  imports: [FormsModule],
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

  request = signal<ChaiRequest | null>(null);
  loading = signal(true);
  submitting = signal(false);
  error = signal('');

  name = '';

  // Index of the furthest step reached (-1 when no request yet).
  reached = computed(() => {
    const r = this.request();
    return r ? STEPS.findIndex((s) => s.key === r.status) : -1;
  });

  constructor() {
    const saved = localStorage.getItem(STORAGE_KEY);
    const savedName = localStorage.getItem('tm_chai_name');
    if (savedName) this.name = savedName;
    if (!saved) {
      this.loading.set(false);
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
        this.loading.set(false);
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
    this.http
      .post<ChaiRequest>(this.base, { name }, { context: this.ctx })
      .subscribe({
        next: (r) => {
          localStorage.setItem(STORAGE_KEY, r.id);
          localStorage.setItem('tm_chai_name', name);
          this.request.set(r);
          this.submitting.set(false);
          this.startPolling();
        },
        error: (err) => {
          this.error.set(err?.error?.error || 'Request moklaai nahi. Pachi try karo.');
          this.submitting.set(false);
        },
      });
  }

  newRequest() {
    this.stopPolling();
    localStorage.removeItem(STORAGE_KEY);
    this.request.set(null);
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
      const r = this.request();
      if (!r) return;
      this.http.get<ChaiRequest>(`${this.base}/${r.id}`, { context: this.ctx }).subscribe({
        next: (fresh) => {
          this.request.set(fresh);
          if (fresh.status === 'arrived') this.stopPolling();
        },
        error: () => {},
      });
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
