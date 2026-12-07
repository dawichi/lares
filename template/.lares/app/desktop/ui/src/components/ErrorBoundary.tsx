/** Keeps a failure inside one view or chart (spec/ui.md, States): the rest of the app keeps working. */
import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<
  { readonly children: ReactNode; readonly fallback: (message: string) => ReactNode; readonly resetKey?: string },
  { readonly message: string | null; readonly key: string | undefined }
> {
  override state = { message: null as string | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }

  static getDerivedStateFromProps(props: { resetKey?: string }, state: { key: string | undefined }) {
    return props.resetKey !== state.key ? { message: null, key: props.resetKey } : null;
  }

  override render() {
    return this.state.message === null ? this.props.children : this.props.fallback(this.state.message);
  }
}
