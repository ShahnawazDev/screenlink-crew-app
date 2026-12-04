/**
 * Types for the two host modules this bundle imports. They are not on npm: the Kiro Crew
 * dashboard's import map serves them at runtime, so only the names this page uses are
 * declared, with the shapes the host's own declarations give (static/dist/vendor/kirocrew-app-sdk.d.ts).
 */
declare module '@kirocrew/app-sdk' {
  export interface AppApi {
    request<T = unknown>(path: string, init?: RequestInit): Promise<T>
    get<T = unknown>(path: string, init?: RequestInit): Promise<T>
    post<T = unknown>(path: string, body?: unknown, init?: RequestInit): Promise<T>
  }
  /** A scoped non-2xx: `body` is the raw response text. */
  export interface AppApiError extends Error {
    readonly status: number
    readonly body: string
  }
  export interface ChatLaunchOptions {
    agent?: string
    message?: string
    slotKey?: string
    autoSend?: boolean
  }
  export function useAppApi(): AppApi
  export function useChatLauncher(): { openChat: (opts?: ChatLaunchOptions) => void }
  export function useNotify(): (message: string, opts?: { type?: 'info' | 'success' | 'error' }) => void
}

declare module '@kirocrew/app-sdk/ui' {
  import type {
    ButtonHTMLAttributes,
    ComponentPropsWithoutRef,
    ForwardRefExoticComponent,
    InputHTMLAttributes,
    ReactNode,
    RefAttributes,
  } from 'react'
  export function Card(props: Omit<ComponentPropsWithoutRef<'div'>, 'dangerouslySetInnerHTML'>): JSX.Element
  export function CardTitle(props: Omit<ComponentPropsWithoutRef<'h3'>, 'dangerouslySetInnerHTML'>): JSX.Element
  export const Btn: ForwardRefExoticComponent<
    ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean; primary?: boolean; busy?: boolean } & RefAttributes<HTMLButtonElement>
  >
  export const Input: ForwardRefExoticComponent<InputHTMLAttributes<HTMLInputElement> & RefAttributes<HTMLInputElement>>
  export function Badge(
    props: { variant: 'ok' | 'err' | 'warn' | 'aim' | 'muted'; children: ReactNode } & Omit<
      ComponentPropsWithoutRef<'span'>,
      'children' | 'dangerouslySetInnerHTML'
    >,
  ): JSX.Element
  export function StatCard(props: {
    label: string
    value?: string | number | null
    accent?: boolean
    title?: string
    className?: string
  }): JSX.Element
  export function PageHeader(props: { title: ReactNode; subtitle?: string; actions?: ReactNode }): JSX.Element
  export function EmptyState(props: { icon: ReactNode; title: string; subtitle?: string; action?: ReactNode; testId?: string }): JSX.Element
  export interface Segment<T extends string = string> {
    key: T
    label: string
    tooltip?: string
    disabled?: boolean
  }
  export function SegmentedControl<T extends string = string>(props: {
    segments: Segment<T>[]
    value: T
    onChange: (value: T) => void
    ariaLabel?: string
    collapse?: boolean
    wrap?: boolean | 'hug'
  }): JSX.Element
  export function ErrorNotice(props: {
    message?: string | null
    title?: string
    variant?: 'block' | 'inline'
    onDismiss?: () => void
    className?: string
    testId?: string
  }): JSX.Element | null
}
