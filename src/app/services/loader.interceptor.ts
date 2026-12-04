import { HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize } from 'rxjs';
import { LoaderService } from './loader.service';

/** Pass `new HttpContext().set(SKIP_LOADER, true)` to keep a call off the full-page loader. */
export const SKIP_LOADER = new HttpContextToken<boolean>(() => false);

/** Shows the global loader for every API call, whether it succeeds, fails or is cancelled. */
export const loaderInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.context.get(SKIP_LOADER)) return next(req);
  const loader = inject(LoaderService);
  loader.start();
  return next(req).pipe(finalize(() => loader.stop()));
};
