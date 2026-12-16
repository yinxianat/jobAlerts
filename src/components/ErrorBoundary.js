"use client";
/**
 * Component-level error boundary (plan §22). Adapted from AhaReading
 * src/components/ErrorBoundary.js on 2026-11-27. Reports to
 * /api/client-error and offers a retry and a way out.
 */
import { Component } from "react";
import Link from "next/link";
import { reportClientError } from "#lib/client/report-error.js";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    reportClientError(error, { kind: "render", componentStack: info?.componentStack, source: this.props.name || "boundary" });
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-[480px] px-4 py-10 text-center">
        <h2 className="text-[20px] font-semibold">Something went wrong on this page.</h2>
        <p className="mt-2 text-muted">Your stories, jobs and companies are safe. Try again, or go back to the Skill Mall.</p>
        <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
          <button type="button" onClick={() => this.setState({ hasError: false })} className="min-h-[44px] rounded-md bg-accent px-4 font-semibold text-accent-fg">
            Try again
          </button>
          <Link href="/mall" className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-border px-4 font-semibold text-text no-underline">
            Go to Skill Mall
          </Link>
        </div>
      </div>
    );
  }
}
