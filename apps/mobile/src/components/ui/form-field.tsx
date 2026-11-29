import { type Control, Controller, type FieldPath, type FieldValues } from "react-hook-form"
import { StyleSheet, TextInput, type TextInputProps, View } from "react-native"

import { ThemedText } from "@/components/themed-text"
import { BrandPalette, Radii, Spacing } from "@/constants/theme"

export interface FormTextFieldProps<TFieldValues extends FieldValues> extends Omit<
  TextInputProps,
  "value" | "onChangeText" | "onBlur" | "style"
> {
  readonly control: Control<TFieldValues>
  readonly name: FieldPath<TFieldValues>
  readonly label?: string
}

/**
 * Controlled React Native TextInput wired to React Hook Form with inline field error display.
 */
export function FormTextField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  ...inputProps
}: FormTextFieldProps<TFieldValues>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field: { onChange, onBlur, value }, fieldState: { error } }) => (
        <View style={styles.container}>
          {label ? <ThemedText type="smallBold">{label}</ThemedText> : null}
          <TextInput
            {...inputProps}
            style={[styles.input, error ? styles.inputError : null]}
            placeholderTextColor={BrandPalette.muted}
            value={typeof value === "string" ? value : ""}
            onBlur={onBlur}
            onChangeText={onChange}
          />
          {error?.message ? (
            <ThemedText type="small" style={styles.errorText}>
              {error.message}
            </ThemedText>
          ) : null}
        </View>
      )}
    />
  )
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.one,
  },
  input: {
    borderWidth: 1,
    borderColor: BrandPalette.line,
    backgroundColor: BrandPalette.white,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 14,
    color: BrandPalette.ink,
  },
  inputError: {
    borderColor: "#b91c1c",
  },
  errorText: {
    color: "#b91c1c",
  },
})
