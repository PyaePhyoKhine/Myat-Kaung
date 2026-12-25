import { forwardRef, useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

export const PasswordInput = forwardRef<HTMLInputElement, Props>(function PasswordInput(props, ref) {
  const [show, setShow] = useState(false);
  const label = show ? "စကားဝှက် ဖျောက်မည်" : "စကားဝှက် ပြမည်";
  return (
    <div className="password-input">
      <input {...props} ref={ref} type={show ? "text" : "password"} />
      <button
        type="button"
        className="password-input__toggle"
        aria-label={label}
        aria-pressed={show}
        title={label}
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setShow((current) => !current)}
      >
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
});
