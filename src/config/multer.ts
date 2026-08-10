import multer from "multer";
import path from "path";
import fs from "fs";
import { randomUUID } from "crypto";

const uploadDir = process.env.UPLOAD_DIR || "uploads";

fs.mkdirSync(uploadDir, {
    recursive: true
});

export const upload = multer({

    storage: multer.diskStorage({

        destination(req, file, cb) {

            cb(null, uploadDir);

        },

        filename(req, file, cb) {

            cb(
                null,
                `${randomUUID()}${path.extname(file.originalname)}`
            );

        }

    }),

    fileFilter(req, file, cb) {

        if (
            path.extname(file.originalname).toLowerCase() !== ".igc"
        ) {

            return cb(new Error("Only .igc files are allowed"));

        }

        cb(null, true);

    },

    limits: {

        fileSize: 20 * 1024 * 1024

    }

});