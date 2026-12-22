import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

type State = { hasError: boolean; message: string };

export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode; label?: string },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'خطای غیرمنتظره در نمایش این بخش رخ داد.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('[LeadRadar ErrorBoundary]', this.props.label || 'app', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <section className="error-boundary-card" role="alert">
        <div className="error-boundary-icon">
          <AlertTriangle size={24} />
        </div>
        <h2>مشکلی در نمایش {this.props.label || 'برنامه'} پیش آمد</h2>
        <p>{this.state.message}</p>
        <div className="error-boundary-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => this.setState({ hasError: false, message: '' })}
          >
            <RefreshCw size={15} /> تلاش مجدد
          </button>
          <button
            type="button"
            className="ghost-button"
            onClick={() => window.location.reload()}
          >
            بارگذاری دوباره صفحه
          </button>
        </div>
      </section>
    );
  }
}
