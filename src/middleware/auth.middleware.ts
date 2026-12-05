import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";


export interface AuthRequest extends Request {
  user?: {
    userId: string;
    role: string;
  };
}

export const isAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  try {

    const token = req.cookies.token; 

    if (!token) {
      return res.status(401).json({ message: "No token provided, access denied" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as {
      userId: string;
      role: string;
    };

    if (decoded.role !== "ADMIN") {
      return res.status(403).json({ message: "Access denied. Admins only." });
    }

    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

/** Role of the second login that may open only the custom-assessment pages. */
export const ASSESSMENT_EDITOR = "ASSESSMENT_EDITOR";

/**
 * Admin, or the assessment-only login. Used only on the custom-assessment admin
 * routes (/api/coming-soon/admin…); every other admin route keeps isAdmin, so
 * this login cannot reach payments, users or any other setting.
 */
export const isAssessmentEditor = (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const token = req.cookies.token;
    if (!token) {
      return res.status(401).json({ message: "No token provided, access denied" });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as { userId: string; role: string };
    if (decoded.role !== "ADMIN" && decoded.role !== ASSESSMENT_EDITOR) {
      return res.status(403).json({ message: "Access denied." });
    }
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};
