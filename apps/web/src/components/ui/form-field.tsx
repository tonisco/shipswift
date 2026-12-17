"use client"

import { cn } from "cn"
import * as React from "react"
import { type Control, Controller, type FieldPath, type FieldValues } from "react-hook-form"

import { Input } from "./input"
import { Label } from "./label"
import { Select } from "./select"
import { Textarea } from "./textarea"

export interface SelectOption {
  readonly value: string
  readonly label: string
}

interface FieldWrapperProps {
  readonly id: string
  readonly label: string
  readonly srOnlyLabel?: boolean
  readonly labelClassName?: string
  readonly description?: string
  readonly errorMessage?: string
  readonly className?: string
  readonly children: React.ReactNode
}

function FieldWrapper({
  id,
  label,
  srOnlyLabel = false,
  labelClassName,
  description,
  errorMessage,
  className,
  children,
}: FieldWrapperProps) {
  return (
    <div
      data-slot="field"
      data-invalid={errorMessage ? "true" : undefined}
      className={cn("flex flex-col gap-1", className)}
    >
      <Label htmlFor={id} className={cn(srOnlyLabel ? "sr-only" : undefined, labelClassName)}>
        {label}
      </Label>
      {children}
      {description && !errorMessage ? (
        <p id={`${id}-desc`} className="text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      {errorMessage ? (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </div>
  )
}

export interface FormTextFieldProps<TFieldValues extends FieldValues> extends Omit<
  React.ComponentProps<typeof Input>,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur"
> {
  readonly control: Control<TFieldValues>
  readonly name: FieldPath<TFieldValues>
  readonly label: string
  readonly srOnlyLabel?: boolean
  readonly labelClassName?: string
  readonly description?: string
  readonly containerClassName?: string
  readonly allowPasswordToggle?: boolean
  readonly valueAsNumber?: boolean
}

/**
 * Controlled web input bound to React Hook Form with consistent label,
 * accessible aria attributes, and inline validation feedback.
 */
export function FormTextField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  srOnlyLabel,
  labelClassName,
  description,
  containerClassName,
  allowPasswordToggle = false,
  valueAsNumber,
  type = "text",
  id: explicitId,
  className,
  ...inputProps
}: FormTextFieldProps<TFieldValues>) {
  const generatedId = React.useId()
  const fieldId = explicitId ?? generatedId
  const [passwordVisible, setPasswordVisible] = React.useState(false)
  const resolvedType = allowPasswordToggle && type === "password" && passwordVisible ? "text" : type

  return (
    <Controller
      control={control}
      name={name}
      render={({ field: { onChange, onBlur, value, ref }, fieldState: { error } }) => {
        const displayValue =
          value === null || value === undefined
            ? ""
            : typeof value === "number"
              ? Number.isNaN(value)
                ? ""
                : String(value)
              : String(value)

        return (
          <FieldWrapper
            id={fieldId}
            label={label}
            srOnlyLabel={srOnlyLabel}
            labelClassName={labelClassName}
            description={description}
            errorMessage={error?.message}
            className={containerClassName}
          >
            {allowPasswordToggle && type === "password" ? (
              <div className="flex items-center rounded-lg border border-border bg-white focus-within:border-navy focus-within:ring-3 focus-within:ring-navy/15">
                <input
                  {...inputProps}
                  id={fieldId}
                  ref={ref}
                  name={name}
                  type={resolvedType}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={
                    error ? `${fieldId}-error` : description ? `${fieldId}-desc` : undefined
                  }
                  value={displayValue}
                  onBlur={onBlur}
                  onChange={(event) => onChange(event.target.value)}
                  className={cn(
                    "w-full bg-transparent px-3 py-2 text-sm text-navy outline-none",
                    className,
                  )}
                />
                <button
                  type="button"
                  onClick={() => setPasswordVisible((prev) => !prev)}
                  className="px-3 text-xs font-semibold text-muted-foreground hover:text-navy"
                >
                  {passwordVisible ? "Hide" : "Show"}
                </button>
              </div>
            ) : (
              <Input
                {...inputProps}
                id={fieldId}
                ref={ref}
                name={name}
                type={resolvedType}
                aria-invalid={error ? true : undefined}
                aria-describedby={
                  error ? `${fieldId}-error` : description ? `${fieldId}-desc` : undefined
                }
                value={displayValue}
                onBlur={onBlur}
                onChange={(event) => {
                  const nextRaw = event.target.value
                  const resolvedValueAsNumber = valueAsNumber ?? type === "number"
                  if (resolvedValueAsNumber) {
                    onChange(nextRaw === "" ? undefined : Number(nextRaw))
                  } else {
                    onChange(nextRaw)
                  }
                }}
                className={className}
              />
            )}
          </FieldWrapper>
        )
      }}
    />
  )
}

export interface FormSelectFieldProps<TFieldValues extends FieldValues> extends Omit<
  React.ComponentProps<typeof Select>,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur"
> {
  readonly control: Control<TFieldValues>
  readonly name: FieldPath<TFieldValues>
  readonly label: string
  readonly srOnlyLabel?: boolean
  readonly labelClassName?: string
  readonly description?: string
  readonly containerClassName?: string
  readonly options?: readonly SelectOption[]
}

/**
 * Controlled select input bound to React Hook Form.
 */
export function FormSelectField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  srOnlyLabel,
  labelClassName,
  description,
  containerClassName,
  options,
  children,
  id: explicitId,
  ...selectProps
}: FormSelectFieldProps<TFieldValues>) {
  const generatedId = React.useId()
  const fieldId = explicitId ?? generatedId

  return (
    <Controller
      control={control}
      name={name}
      render={({ field: { onChange, onBlur, value, ref }, fieldState: { error } }) => (
        <FieldWrapper
          id={fieldId}
          label={label}
          srOnlyLabel={srOnlyLabel}
          labelClassName={labelClassName}
          description={description}
          errorMessage={error?.message}
          className={containerClassName}
        >
          <Select
            {...selectProps}
            id={fieldId}
            ref={ref}
            name={name}
            aria-invalid={error ? true : undefined}
            aria-describedby={
              error ? `${fieldId}-error` : description ? `${fieldId}-desc` : undefined
            }
            value={value === null || value === undefined ? "" : String(value)}
            onBlur={onBlur}
            onChange={(event) => onChange(event.target.value)}
          >
            {options
              ? options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))
              : children}
          </Select>
        </FieldWrapper>
      )}
    />
  )
}

export interface FormTextareaFieldProps<TFieldValues extends FieldValues> extends Omit<
  React.ComponentProps<typeof Textarea>,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur"
> {
  readonly control: Control<TFieldValues>
  readonly name: FieldPath<TFieldValues>
  readonly label: string
  readonly srOnlyLabel?: boolean
  readonly labelClassName?: string
  readonly description?: string
  readonly containerClassName?: string
}

/**
 * Controlled textarea input bound to React Hook Form.
 */
export function FormTextareaField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  srOnlyLabel,
  labelClassName,
  description,
  containerClassName,
  id: explicitId,
  ...textareaProps
}: FormTextareaFieldProps<TFieldValues>) {
  const generatedId = React.useId()
  const fieldId = explicitId ?? generatedId

  return (
    <Controller
      control={control}
      name={name}
      render={({ field: { onChange, onBlur, value, ref }, fieldState: { error } }) => (
        <FieldWrapper
          id={fieldId}
          label={label}
          srOnlyLabel={srOnlyLabel}
          labelClassName={labelClassName}
          description={description}
          errorMessage={error?.message}
          className={containerClassName}
        >
          <Textarea
            {...textareaProps}
            id={fieldId}
            ref={ref}
            name={name}
            aria-invalid={error ? true : undefined}
            aria-describedby={
              error ? `${fieldId}-error` : description ? `${fieldId}-desc` : undefined
            }
            value={value === null || value === undefined ? "" : String(value)}
            onBlur={onBlur}
            onChange={(event) => onChange(event.target.value)}
          />
        </FieldWrapper>
      )}
    />
  )
}

export interface FormCheckboxFieldProps<TFieldValues extends FieldValues> {
  readonly control: Control<TFieldValues>
  readonly name: FieldPath<TFieldValues>
  readonly label: string
  readonly description?: string
  readonly containerClassName?: string
  readonly disabled?: boolean
}

/**
 * Controlled checkbox field bound to React Hook Form.
 */
export function FormCheckboxField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  description,
  containerClassName,
  disabled,
}: FormCheckboxFieldProps<TFieldValues>) {
  const fieldId = React.useId()

  return (
    <Controller
      control={control}
      name={name}
      render={({ field: { onChange, onBlur, value, ref }, fieldState: { error } }) => (
        <div className={cn("flex flex-col gap-1", containerClassName)}>
          <label
            htmlFor={fieldId}
            className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-navy"
          >
            <input
              id={fieldId}
              ref={ref}
              name={name}
              type="checkbox"
              disabled={disabled}
              checked={Boolean(value)}
              onBlur={onBlur}
              onChange={(event) => onChange(event.target.checked)}
              className="size-4 rounded border-border accent-navy"
            />
            <span>{label}</span>
          </label>
          {description && !error ? (
            <p className="pl-6 text-xs text-muted-foreground">{description}</p>
          ) : null}
          {error?.message ? (
            <p role="alert" className="pl-6 text-xs font-medium text-destructive">
              {error.message}
            </p>
          ) : null}
        </div>
      )}
    />
  )
}
