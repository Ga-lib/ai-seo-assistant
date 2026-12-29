import tseslint from "typescript-eslint";

export default tseslint.config({ ignores: ["dist", "node_modules", ".wrangler", "src/ui"] }, ...tseslint.configs.recommended);
