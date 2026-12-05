BEGIN;

CREATE TABLE "UserProfile" (
    "account_id" UUID NOT NULL,
    "first_name" TEXT,
    "last_name" TEXT,
    "birth_date" DATE,
    "gender" TEXT,

    CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("account_id"),
    CONSTRAINT "UserProfile_account_id_fkey" FOREIGN KEY ("account_id")
        REFERENCES "UserAccount" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

COMMIT;
