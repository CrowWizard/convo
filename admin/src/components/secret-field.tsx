import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/*
 * SecretField — password-masked input for API keys / endpoints.
 * Per DESIGN.md §5 Form: sensitive fields never echo back as plain text.
 * The toggled value lives only in component state; backend is expected to not
 * return the raw secret on read (only a masked placeholder endpoint verifies).
 */
export function SecretField({
  placeholder = "未配置",
  displayValue,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { displayValue?: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex items-stretch gap-2">
      <Input
        type={visible ? "text" : "password"}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={props.value ?? displayValue}
        className={cn(props.className)}
        {...props}
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={visible ? "隐藏" : "显示"}
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </Button>
    </div>
  );
}