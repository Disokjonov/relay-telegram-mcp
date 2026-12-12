import {sqliteTable, text, integer} from "drizzle-orm/sqlite-core";
export const grants = sqliteTable("grants",{id:text("id").primaryKey()});
export const state = sqliteTable("state",{key:text("key").primaryKey(),value:text("value").notNull()});
export const audit = sqliteTable("audit",{id:integer("id").primaryKey({autoIncrement:true}),at:integer("at").notNull(),op:text("op").notNull(),outcome:text("outcome").notNull()});
export const rate = sqliteTable("rate",{key:text("key").primaryKey(),window:integer("window").notNull(),count:integer("count").notNull()});
