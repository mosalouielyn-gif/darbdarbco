"use client";

import * as React from "react";

import { getNumericValueTone } from "../../lib/numeric-value-display";
import { cn } from "./utils";

function getTableCellText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(getTableCellText).join("");
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return getTableCellText(node.props.children);
  }

  return "";
}

function applyNegativeTextTone(node: React.ReactNode): React.ReactNode {
  if (Array.isArray(node)) {
    return node.map((child) => applyNegativeTextTone(child));
  }

  if (React.isValidElement<{ children?: React.ReactNode; className?: string }>(node)) {
    if (node.type === React.Fragment) {
      return <span className="!text-red-700">{applyNegativeTextTone(node.props.children)}</span>;
    }

    return React.cloneElement(node, {
      className: cn(node.props.className, "!text-red-700"),
      children: applyNegativeTextTone(node.props.children),
    });
  }

  return <span className="!text-red-700">{node}</span>;
}

function highlightNegativeTableCellValues(node: React.ReactNode): React.ReactNode {
  const text = getTableCellText(node).trim();

  if (getNumericValueTone(text) === "negative") {
    return applyNegativeTextTone(node);
  }

  if (Array.isArray(node)) {
    return node.map((child) => highlightNegativeTableCellValues(child));
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return React.cloneElement(node, {
      children: highlightNegativeTableCellValues(node.props.children),
    });
  }

  return node;
}

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto overscroll-x-contain"
    >
      <table
        data-slot="table"
        className={cn("w-full min-w-max caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-muted/50 border-t font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "text-foreground h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-xs sm:text-sm [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap text-xs sm:text-sm [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
      children={highlightNegativeTableCellValues(props.children)}
    />
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("text-muted-foreground mt-4 text-sm", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
};
