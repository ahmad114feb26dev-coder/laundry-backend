import { AppError } from '../utils/AppError.js';

export function validate(schemas) {
  return (req, _res, next) => {
    const errors = [];
    req.validated = req.validated || {};

    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(req[part]);
      if (!result.success) {
        for (const issue of result.error.issues) {
          errors.push({
            path: issue.path.join('.') || part,
            message: issue.message,
          });
        }
      } else {
        req.validated[part] = result.data;
        if (part === 'body') {
          req.body = result.data;
        }
      }
    }

    if (errors.length > 0) {
      return next(
        new AppError(errors[0].message || 'Validation failed', 400, 'VALIDATION_ERROR', errors)
      );
    }

    return next();
  };
}
